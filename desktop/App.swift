import AppKit
import WebKit
import UniformTypeIdentifiers

private struct Ready: Decodable {
    let port: Int
    let token: String
}

final class DesktopApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var editor: WKWebView!
    private let store = WKWebsiteDataStore.nonPersistent()
    private var guideWindow: NSWindow?
    private var process: Process?
    private var lifetime: FileHandle?
    private var origin: URL?
    private var loaded = false
    private var quitting = false
    private var checkingEdits = false
    private var showedFailure = false
    private var checkedAccount = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        configuration.userContentController.add(self, name: "accountSetup")
        editor = WKWebView(frame: .zero, configuration: configuration)
        editor.navigationDelegate = self
        editor.uiDelegate = self
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 800)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1380, screen.width * 0.93), height: min(920, screen.height * 0.91)),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "公众号编辑器"
        window.minSize = NSSize(width: 650, height: 450)
        window.contentView = editor
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        NSApp.mainMenu = makeMenus()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        do { try startService() }
        catch { showFailure("请检查应用是否完整，再重新打开。") }
    }

    private func startService() throws {
        guard let directory = Bundle.main.resourceURL else { throw CocoaError(.fileNoSuchFile) }
        let child = Process(), output = Pipe(), input = Pipe()
        child.executableURL = directory.appendingPathComponent("runtime/bin/node")
        child.currentDirectoryURL = directory.appendingPathComponent("editor", isDirectory: true)
        child.arguments = [directory.appendingPathComponent("editor/desktop/service.mjs").path]
        let allowed = ["HOME", "TMPDIR", "USER", "LOGNAME", "LANG", "LC_ALL", "WECHAT_EDITOR_ROOT"]
        var environment = ProcessInfo.processInfo.environment.filter { allowed.contains($0.key) }
        environment["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        child.environment = environment
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
        child.standardInput = input
        child.terminationHandler = { [weak self] exited in
            DispatchQueue.main.async {
                guard let self, self.process === exited, !self.quitting else { return }
                self.origin = nil
                self.showFailure("本地服务已停止。请重新打开公众号编辑器。")
            }
        }
        process = child
        lifetime = input.fileHandleForWriting
        try child.run()
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var data = Data()
            while data.count < 1024 {
                let part = output.fileHandleForReading.availableData
                if part.isEmpty { break }
                data.append(part)
                if data.contains(10) { break }
            }
            let ready = data.count < 1024 ? try? JSONDecoder().decode(Ready.self, from: data) : nil
            let issue = data.count < 1024 ? try? JSONDecoder().decode([String:String].self, from: data) : nil
            DispatchQueue.main.async {
                guard let self, self.process === child else { return }
                if issue?["error"] == "workspace" {
                    self.showFailure("暂时无法打开文稿目录。请检查目录是否可访问；如果 macOS 询问是否允许访问“下载”文件夹，请选择允许，然后重试。")
                } else { self.connect(ready) }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, self.process === child, self.origin == nil, !self.quitting else { return }
            self.showFailure("本地服务启动超时。请重新打开应用。")
        }
    }

    private func connect(_ ready: Ready?) {
        guard !showedFailure, !quitting else { return }
        guard process?.isRunning == true, let ready, (1...65535).contains(ready.port),
              ready.token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              let url = URL(string: "http://127.0.0.1:\(ready.port)/"),
              let cookie = HTTPCookie(properties: [.name: "wxdesktop", .value: ready.token, .domain: "127.0.0.1", .path: "/",
                                                   .sameSitePolicy: "Strict", HTTPCookiePropertyKey("HttpOnly"): "TRUE"]) else {
            showFailure("未能连接随应用启动的本地服务。")
            return
        }
        origin = url
        store.httpCookieStore.setCookie(cookie) { [weak self] in
            guard let self, self.origin == url, !self.quitting else { return }
            self.editor.load(URLRequest(url: url))
        }
    }

    private func showFailure(_ message: String) {
        guard !showedFailure, !quitting else { return }
        showedFailure = true
        let alert = NSAlert()
        alert.messageText = "编辑器服务未就绪"
        alert.informativeText = message
        if loaded {
            alert.addButton(withTitle: "好")
            alert.beginSheetModal(for: window)
        } else {
            alert.addButton(withTitle: "重试")
            alert.addButton(withTitle: "退出")
            alert.beginSheetModal(for: window) { result in
                guard result == .alertFirstButtonReturn else { NSApp.terminate(nil); return }
                try? self.lifetime?.close()
                self.process = nil
                self.showedFailure = false
                do { try self.startService() }
                catch { self.showFailure("请检查应用是否完整，再重试。") }
            }
        }
    }

    private func isLocal(_ url: URL) -> Bool {
        guard let origin, process?.isRunning == true else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port && url.user == nil && url.password == nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        let isGuide = ["/ai-guide", "/desktop-guide"].contains(url.path)
        if isLocal(url), action.targetFrame?.isMainFrame == true,
           (webView === editor && url.path == "/" || webView !== editor && isGuide) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame else { return }
        if isLocal(url), isGuide { openGuide(url.path) }
        else if url.scheme == "https", url.user == nil, url.password == nil { NSWorkspace.shared.open(url) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === editor, let url = webView.url, isLocal(url) else { return }
        loaded = true
        if !checkedAccount {
            checkedAccount = true
            if !AccountSetup.hasConfiguration { accountSetup() }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "accountSetup", message.webView === editor, message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, isLocal(url), url.path == "/",
              message.frameInfo.securityOrigin.protocol == origin?.scheme, message.frameInfo.securityOrigin.host == origin?.host,
              message.frameInfo.securityOrigin.port == origin?.port else { return }
        accountSetup()
    }

    @objc private func accountFromMenu() {
        guard loaded else { accountSetup(); return }
        editor.evaluateJavaScript("Boolean(window.wechatEditorHasPendingOperation?.())") { [weak self] value, error in
            guard let self, self.window.attachedSheet == nil else { return }
            if error != nil || value as? Bool == true {
                let alert = NSAlert()
                alert.messageText = "请在当前操作结束后再打开账号设置。"
                alert.beginSheetModal(for: self.window)
            } else { self.accountSetup() }
        }
    }

    private func accountSetup() {
        guard window.attachedSheet == nil else { return }
        window.makeKeyAndOrderFront(nil)
        AccountSetup.present(parent: window, onSaved: { [weak self] in
            self?.editor.evaluateJavaScript("window.dispatchEvent(new Event('wechat-account-changed'))", completionHandler: nil)
        })
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, webView === editor, let url = frame.request.url, isLocal(url) else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.allowedContentTypes = [.jpeg, .png]
        panel.beginSheetModal(for: window) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard webView === editor, frame.isMainFrame, let url = frame.request.url, isLocal(url),
              window.attachedSheet == nil else { completionHandler(false); return }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "确定")
        alert.beginSheetModal(for: window) { result in completionHandler(result == .alertSecondButtonReturn) }
    }

    private func makeMenus() -> NSMenu {
        let bar = NSMenu()
        func submenu(_ name: String) -> NSMenu {
            let item = NSMenuItem()
            bar.addItem(item)
            let menu = NSMenu(title: name)
            item.submenu = menu
            return menu
        }
        let app = submenu("公众号编辑器")
        app.addItem(withTitle: "退出公众号编辑器", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = submenu("编辑")
        for (name, action, key) in [("撤销","undo:","z"), ("重做","redo:","Z"), ("剪切","cut:","x"), ("复制","copy:","c"), ("粘贴","paste:","v"), ("全选","selectAll:","a")] {
            edit.addItem(withTitle: name, action: Selector(action), keyEquivalent: key)
        }
        let account = submenu("公众号")
        account.addItem(withTitle: "账号与绑定…", action: #selector(accountFromMenu), keyEquivalent: ",").target = self
        let windows = submenu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let help = submenu("帮助")
        help.addItem(withTitle: "使用指南", action: #selector(userGuide), keyEquivalent: "").target = self
        help.addItem(withTitle: "AI 调用指南", action: #selector(aiGuide), keyEquivalent: "").target = self
        return bar
    }

    @objc private func userGuide() { openGuide("/desktop-guide") }
    @objc private func aiGuide() { openGuide("/ai-guide") }
    private func openGuide(_ path: String) {
        guard let origin else { return }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        let reader = WKWebView(frame: .zero, configuration: configuration)
        reader.navigationDelegate = self
        if guideWindow == nil {
            guideWindow = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 780, height: 630),
                                   styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
            guideWindow?.isReleasedWhenClosed = false
            guideWindow?.center()
        }
        guideWindow?.title = path == "/ai-guide" ? "AI 调用指南" : "使用指南"
        guideWindow?.contentView = reader
        guideWindow?.makeKeyAndOrderFront(nil)
        let guideURL = origin.appendingPathComponent(String(path.dropFirst()))
        var components = URLComponents(url: guideURL, resolvingAgainstBaseURL: false)
        if path == "/ai-guide" { components?.queryItems = [URLQueryItem(name: "view", value: "reader")] }
        reader.load(URLRequest(url: components?.url ?? guideURL))
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard loaded, !quitting else { quitting = true; return .terminateNow }
        guard !checkingEdits else { return .terminateLater }
        checkingEdits = true
        editor.evaluateJavaScript("Boolean(window.wechatEditorHasUnsavedChanges?.())") { [weak self] value, error in
            guard let self else { NSApp.reply(toApplicationShouldTerminate: true); return }
            func finish(_ close: Bool) {
                self.checkingEdits = false
                self.quitting = close
                NSApp.reply(toApplicationShouldTerminate: close)
            }
            guard (value as? Bool) == true || error != nil else { finish(true); return }
            guard self.window.attachedSheet == nil else { finish(false); return }
            let alert = NSAlert()
            alert.messageText = "退出前放弃未保存的修改吗？"
            alert.addButton(withTitle: "继续编辑")
            alert.addButton(withTitle: "放弃修改并退出")
            alert.beginSheetModal(for: self.window) { result in finish(result == .alertSecondButtonReturn) }
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        try? lifetime?.close()
    }
}

@main enum Launcher {
    static func main() {
        let app = NSApplication.shared
        let delegate = DesktopApp()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }
}
