import AppKit
import SwiftUI
import UniformTypeIdentifiers
import WebKit

@MainActor
final class DesktopApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    private var window: NSWindow!
    private let workspace = WorkspaceModel()
    private let store = WKWebsiteDataStore.nonPersistent()
    private var guideWindow: NSWindow?
    private var classicWindow: NSWindow?
    private var pendingManuscript: URL?
    private var pendingExport: (filename: String, content: String)?
    private var readyForManuscripts = false
    private var openingManuscript = false
    private var quitting = false
    private var showedFailure = false
    private var checkedAccount = false
    private let updates = AppUpdates()

    func applicationDidFinishLaunching(_ notification: Notification) {
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 800)
        window = NSWindow(
            contentRect: NSRect(
                x: 0,
                y: 0,
                width: min(1440, screen.width * 0.94),
                height: min(940, screen.height * 0.92)
            ),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "公众号编辑器"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        let toolbar = NSToolbar(identifier: "WechatEditorUnifiedBar")
        toolbar.showsBaselineSeparator = false
        window.toolbar = toolbar
        window.toolbarStyle = .unified
        window.minSize = NSSize(width: 980, height: 640)
        let hosting = EditorHostingView(rootView: NativeEditorView(model: workspace))
        hosting.safeAreaRegions = []
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("WechatEditorMainWindow")

        workspace.onServiceReady = { [weak self] in
            guard let self else { return }
            self.readyForManuscripts = true
            let hasRequestedFile = self.pendingManuscript != nil
            self.openPendingManuscript()
            if !self.checkedAccount {
                self.checkedAccount = true
                if !hasRequestedFile && !AccountSetup.hasConfiguration {
                    self.accountSetup()
                }
            }
        }
        workspace.onAccountSettings = { [weak self] in
            guard let self else { return }
            Task {
                for _ in 0..<30 where self.window.attachedSheet != nil { try? await Task.sleep(nanoseconds: 50_000_000) }
                self.accountSetup()
            }
        }
        workspace.onServiceError = { [weak self] message in
            self?.showFailure(message)
        }
        workspace.onExportTextFile = { [weak self] filename, content in
            self?.exportTextFile(filename: filename, content: content)
        }

        NSApp.mainMenu = makeMenus()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        updates.start(in: window)

        Task {
            await workspace.bootstrap()
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        pendingManuscript = urls.last
        openPendingManuscript()
    }

    func windowDidEndSheet(_ notification: Notification) {
        Task {
            if let pendingExport, window.attachedSheet == nil {
                self.pendingExport = nil
                exportTextFile(filename: pendingExport.filename, content: pendingExport.content)
            }
            openPendingManuscript()
        }
    }

    private func openPendingManuscript() {
        guard readyForManuscripts, !openingManuscript, !quitting, window.attachedSheet == nil,
              let file = pendingManuscript, let root = workspace.backend.workspaceRoot else { return }
        openingManuscript = true
        pendingManuscript = nil
        Task {
            await workspace.openSavedManuscript(file, in: root)
            openingManuscript = false
            openPendingManuscript()
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        updates.checkIfDue()
        Task { await workspace.refreshExternalChanges() }
    }

    private func showFailure(_ message: String) {
        guard !showedFailure, !quitting else { return }
        showedFailure = true
        let alert = NSAlert()
        alert.messageText = "编辑器服务未就绪"
        alert.informativeText = message
        alert.addButton(withTitle: "重试")
        alert.addButton(withTitle: "退出")
        alert.beginSheetModal(for: window) { [weak self] result in
            guard let self else { return }
            guard result == .alertFirstButtonReturn else {
                NSApp.terminate(nil)
                return
            }
            self.workspace.backend.stop()
            self.showedFailure = false
            Task { await self.workspace.bootstrap() }
        }
    }

    private func exportTextFile(filename: String, content: String) {
        guard window.attachedSheet == nil else {
            pendingExport = (filename, content)
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = filename
        if filename.lowercased().hasSuffix(".html") {
            panel.allowedContentTypes = [.html]
        } else if let md = UTType(filenameExtension: "md") {
            panel.allowedContentTypes = [md, .plainText]
        } else {
            panel.allowedContentTypes = [.plainText]
        }
        panel.beginSheetModal(for: window) { [weak self] result in
            guard result == .OK, let dest = panel.url else { return }
            do {
                try content.write(to: dest, atomically: true, encoding: .utf8)
                self?.workspace.showToast("已导出：\(dest.lastPathComponent)")
            } catch {
                guard let self else { return }
                let alert = NSAlert()
                alert.messageText = "导出文件失败"
                alert.informativeText = error.localizedDescription
                alert.beginSheetModal(for: self.window)
            }
        }
    }

    @objc private func accountFromMenu() {
        accountSetup()
    }

    private func accountSetup() {
        guard window.attachedSheet == nil else { return }
        window.makeKeyAndOrderFront(nil)
        AccountSetup.present(parent: window, onSaved: { [weak self] in
            guard let self else { return }
            self.workspace.showToast("公众号账号配置已更新")
            Task { await self.workspace.refreshAccount(forceProfile: false) }
        })
    }

    // MARK: - Native Menu Actions

    @objc private func menuNewArticle() { Task { await workspace.createNewArticle() } }
    @objc private func menuImportMarkdown() { workspace.pickAndImportMarkdown() }
    @objc private func menuSave() { Task { await workspace.saveNow(auto: false) } }
    @objc private func menuSaveCopy() {
        let id = workspace.currentDoc.id
        guard !id.isEmpty else { return }
        let title = workspace.currentDoc.title.isEmpty ? "未命名文章" : workspace.currentDoc.title
        Task { await workspace.duplicateArticle(id: id, title: title) }
    }
    @objc private func menuSaveSnapshot() { workspace.saveSnapshot(silent: false) }
    @objc private func menuOpenHistory() { workspace.showHistorySheet = true }
    @objc private func menuRevealArticlesFolder() { workspace.revealArticlesFolderInFinder() }
    @objc private func menuExportMarkdown() { Task { await workspace.exportMarkdownFile() } }
    @objc private func menuExportHTML() { Task { await workspace.exportHTMLFile() } }
    @objc private func menuFind() { workspace.openFindInterface() }
    @objc private func menuCopyTitle() { workspace.copyTitle() }
    @objc private func menuCopyWechatHTML() { Task { await workspace.copyWechatRichHTML() } }
    @objc private func menuOpenCover() { workspace.showCoverSheet = true }
    @objc private func menuOpenPreflight() { workspace.showPreflightSheet = true }
    @objc private func menuOpenPublish() { workspace.showPublishSheet = true }
    @objc private func menuOpenWechatTools() { workspace.showWechatToolsSheet = true }
    @objc private func menuInsertLink() { workspace.showHyperlinkSheet = true }
    @objc private func menuInsertTable() { workspace.insertMarkdownBlock("| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |") }
    @objc private func menuInsertCodeBlock() { workspace.insertMarkdownBlock("```\n代码示例\n```") }
    @objc private func menuInsertDivider() { workspace.insertMarkdownBlock("---") }
    @objc private func menuInsertQuoteCard() { workspace.insertMarkdownBlock(":::quote\n在这里写下核心金句。\n---\n观点出处\n:::") }
    @objc private func menuInsertNoticeCard() { workspace.insertMarkdownBlock(":::notice\n重点提示\n---\n补充一条关键结论或避坑提醒。\n:::") }
    @objc private func menuInsertPointCard() { workspace.insertMarkdownBlock(":::card\n要点卡片\n---\n用简洁条目总结本节核心内容。\n:::") }
    @objc private func menuInsertGallery() { workspace.insertAssetsAsGallery() }
    @objc private func menuAppendFooter() { workspace.appendFooterTemplate() }
    @objc private func menuUndo() {
        if window.firstResponder is NSTextView {
            NSApp.sendAction(Selector(("undo:")), to: nil, from: nil)
        } else {
            workspace.editor.undo()
        }
    }
    @objc private func menuRedo() {
        if window.firstResponder is NSTextView {
            NSApp.sendAction(Selector(("redo:")), to: nil, from: nil)
        } else {
            workspace.editor.redo()
        }
    }
    @objc private func menuMoveParaUp() { workspace.editor.moveCurrentParagraph(up: true) }
    @objc private func menuMoveParaDown() { workspace.editor.moveCurrentParagraph(up: false) }
    @objc private func menuDuplicateBlock() { workspace.editor.duplicateCurrentBlock() }
    @objc private func menuDeleteBlock() { workspace.editor.deleteCurrentBlock() }
    @objc private func menuFormatParagraph() { workspace.editor.applyBlockKind(.paragraph) }
    @objc private func menuFormatH1() { workspace.editor.applyBlockKind(.h1) }
    @objc private func menuFormatH2() { workspace.editor.applyBlockKind(.h2) }
    @objc private func menuFormatH3() { workspace.editor.applyBlockKind(.h3) }
    @objc private func menuFormatQuote() { workspace.editor.applyBlockKind(.quote) }
    @objc private func menuFormatBullet() { workspace.editor.applyBlockKind(.bulletList) }
    @objc private func menuFormatOrdered() { workspace.editor.applyBlockKind(.orderedList) }
    @objc private func menuToggleBold() { workspace.editor.toggleBold() }
    @objc private func menuToggleItalic() { workspace.editor.toggleItalic() }
    @objc private func menuToggleUnderline() { workspace.editor.toggleUnderline() }
    @objc private func menuToggleStrike() { workspace.editor.toggleStrike() }
    @objc private func menuCopyStyle() { workspace.editor.copyInlineFormatSnapshot(); workspace.showToast("已拷贝当前文字样式") }
    @objc private func menuPasteStyle() { workspace.editor.pasteCopiedFormat() }
    @objc private func menuClearFormatting() { workspace.editor.clearFormatting() }
    @objc private func menuAlignLeft() { workspace.editor.applyAlignment(.left) }
    @objc private func menuAlignCenter() { workspace.editor.applyAlignment(.center) }
    @objc private func menuAlignRight() { workspace.editor.applyAlignment(.right) }
    @objc private func menuAlignJustify() { workspace.editor.applyAlignment(.justified) }
    @objc private func menuTogglePreview() { Task { await workspace.togglePreviewMode() } }
    @objc private func menuToggleSource() {
        let next = workspace.editorMode == 1 ? 0 : 1
        Task { await workspace.switchEditorMode(to: next) }
    }
    @objc private func menuInsertImage() { workspace.pickAndUploadImage() }
    @objc private func menuZoomIn() { workspace.zoomIn() }
    @objc private func menuZoomOut() { workspace.zoomOut() }
    @objc private func menuZoomReset() { workspace.zoomReset() }
    @objc private func menuToggleSidebar() {
        workspace.focusMode = false
        workspace.showLeftSidebar.toggle()
    }
    @objc private func menuToggleInspector() {
        workspace.focusMode = false
        workspace.showRightInspector.toggle()
    }
    @objc private func menuToggleFocus() { workspace.toggleFocusMode() }

    @objc private func menuToggleAppearance() {
        let isCurrentlyDark = window.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let next = NSAppearance(named: isCurrentlyDark ? .aqua : .darkAqua)
        window.appearance = next
        guideWindow?.appearance = next
        classicWindow?.appearance = next
    }

    @objc private func userGuide() { openLocalWebPage(path: "/desktop-guide", title: "使用指南", isClassic: false) }
    @objc private func openAICopilot() { workspace.showAISheet = true }
    @objc private func continueInCodex() { Task { await workspace.continueInCodex() } }
    @objc private func copyAIHandoff() { Task { await workspace.copyAIHandoff() } }
    @objc private func copyMCPConfiguration() { workspace.copyMCPConfiguration() }
    @objc private func aiGuide() { openLocalWebPage(path: "/ai-guide", title: "AI 调用指南", isClassic: false) }
    @objc private func openClassicWebEditor() { openLocalWebPage(path: "/", title: "公众号编辑器（经典网页版）", isClassic: true) }

    private func openLocalWebPage(path: String, title: String, isClassic: Bool) {
        guard let origin = workspace.backend.baseURL else { return }
        let token = workspace.backend.desktopToken
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        let web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self

        let targetWindow: NSWindow
        if isClassic {
            if classicWindow == nil {
                classicWindow = NSWindow(
                    contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820),
                    styleMask: [.titled, .closable, .resizable, .miniaturizable],
                    backing: .buffered,
                    defer: false
                )
                classicWindow?.isReleasedWhenClosed = false
                classicWindow?.center()
            }
            targetWindow = classicWindow!
        } else {
            if guideWindow == nil {
                guideWindow = NSWindow(
                    contentRect: NSRect(x: 0, y: 0, width: 780, height: 630),
                    styleMask: [.titled, .closable, .resizable, .miniaturizable],
                    backing: .buffered,
                    defer: false
                )
                guideWindow?.isReleasedWhenClosed = false
                guideWindow?.center()
            }
            targetWindow = guideWindow!
        }

        targetWindow.title = title
        targetWindow.appearance = window.appearance
        targetWindow.contentView = web
        targetWindow.makeKeyAndOrderFront(nil)

        let targetURL: URL
        if path == "/" {
            targetURL = origin
        } else {
            let base = origin.appendingPathComponent(String(path.dropFirst()))
            var comps = URLComponents(url: base, resolvingAgainstBaseURL: false)
            if path == "/ai-guide" {
                comps?.queryItems = [URLQueryItem(name: "view", value: "reader")]
            }
            targetURL = comps?.url ?? base
        }

        if let cookie = HTTPCookie(properties: [
            .name: "wxdesktop",
            .value: token,
            .domain: "127.0.0.1",
            .path: "/",
            .sameSitePolicy: "Strict",
            HTTPCookiePropertyKey("HttpOnly"): "TRUE"
        ]) {
            store.httpCookieStore.setCookie(cookie) {
                web.load(URLRequest(url: targetURL))
            }
        } else {
            web.load(URLRequest(url: targetURL))
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let origin = workspace.backend.baseURL else {
            decisionHandler(.cancel)
            return
        }
        if url.host == origin.host && url.port == origin.port {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated, url.scheme == "https" {
            NSWorkspace.shared.open(url)
        }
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
        func item(_ menu: NSMenu, _ title: String, _ sel: Selector, key: String = "", mods: NSEvent.ModifierFlags = [.command]) {
            let mi = NSMenuItem(title: title, action: sel, keyEquivalent: key)
            mi.target = self
            if !key.isEmpty { mi.keyEquivalentModifierMask = mods }
            menu.addItem(mi)
        }

        let app = submenu("公众号编辑器")
        app.addItem(withTitle: "关于公众号编辑器", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "").target = NSApp
        updates.addMenuItems(to: app)
        app.addItem(.separator())
        item(app, "账号与绑定…", #selector(accountFromMenu), key: ",")
        app.addItem(.separator())
        app.addItem(withTitle: "退出公众号编辑器", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = submenu("文件")
        item(file, "新建文稿", #selector(menuNewArticle), key: "n")
        item(file, "导入 Markdown 推文…", #selector(menuImportMarkdown), key: "o")
        file.addItem(.separator())
        item(file, "保存", #selector(menuSave), key: "s")
        item(file, "另存为副本", #selector(menuSaveCopy), key: "s", mods: [.command, .shift])
        item(file, "存为本地历史版本", #selector(menuSaveSnapshot), key: "s", mods: [.command, .option])
        item(file, "浏览历史记录…", #selector(menuOpenHistory), key: "h", mods: [.command, .shift])
        file.addItem(.separator())
        item(file, "导出 Markdown…", #selector(menuExportMarkdown), key: "e", mods: [.command, .shift])
        item(file, "导出独立 HTML…", #selector(menuExportHTML), key: "e", mods: [.command, .shift, .option])
        file.addItem(.separator())
        item(file, "打开本机文稿库", #selector(menuRevealArticlesFolder))

        let edit = submenu("编辑")
        item(edit, "撤销", #selector(menuUndo), key: "z")
        item(edit, "重做", #selector(menuRedo), key: "z", mods: [.command, .shift])
        for (name, action, key) in [
            ("剪切", "cut:", "x"),
            ("复制", "copy:", "c"),
            ("粘贴", "paste:", "v"),
            ("全选", "selectAll:", "a")
        ] {
            edit.addItem(withTitle: name, action: Selector(action), keyEquivalent: key)
        }
        edit.addItem(.separator())
        item(edit, "复制文章标题", #selector(menuCopyTitle))
        item(edit, "复制微信富文本", #selector(menuCopyWechatHTML), key: "c", mods: [.command, .shift])
        edit.addItem(.separator())
        item(edit, "上移当前块", #selector(menuMoveParaUp))
        item(edit, "下移当前块", #selector(menuMoveParaDown))
        item(edit, "复制当前块", #selector(menuDuplicateBlock))
        item(edit, "删除当前块", #selector(menuDeleteBlock))
        edit.addItem(.separator())
        item(edit, "查找与替换…", #selector(menuFind), key: "f")

        let insert = submenu("插入")
        item(insert, "上传并插入图片…", #selector(menuInsertImage), key: "i", mods: [.command, .shift])
        item(insert, "超链接…", #selector(menuInsertLink), key: "k")
        insert.addItem(.separator())
        item(insert, "表格", #selector(menuInsertTable))
        item(insert, "代码块", #selector(menuInsertCodeBlock))
        item(insert, "分隔线", #selector(menuInsertDivider))
        insert.addItem(.separator())
        item(insert, "金句框", #selector(menuInsertQuoteCard))
        item(insert, "重点提示", #selector(menuInsertNoticeCard))
        item(insert, "要点卡片", #selector(menuInsertPointCard))
        item(insert, "横滑图集（需已上传≥2张图）", #selector(menuInsertGallery))
        insert.addItem(.separator())
        item(insert, "追加固定尾注模板", #selector(menuAppendFooter))

        let format = submenu("格式")
        let styleParent = NSMenuItem(title: "段落样式", action: nil, keyEquivalent: "")
        let styleMenu = NSMenu(title: "段落样式")
        item(styleMenu, "正文", #selector(menuFormatParagraph), key: "0", mods: [.command, .option])
        item(styleMenu, "一级标题", #selector(menuFormatH1), key: "1", mods: [.command, .option])
        item(styleMenu, "二级标题", #selector(menuFormatH2), key: "2", mods: [.command, .option])
        item(styleMenu, "三级标题", #selector(menuFormatH3), key: "3", mods: [.command, .option])
        item(styleMenu, "引用块", #selector(menuFormatQuote), key: "q", mods: [.command, .option])
        styleMenu.addItem(.separator())
        item(styleMenu, "项目符号", #selector(menuFormatBullet))
        item(styleMenu, "分级编号", #selector(menuFormatOrdered))
        styleParent.submenu = styleMenu
        format.addItem(styleParent)
        format.addItem(.separator())
        item(format, "加粗", #selector(menuToggleBold), key: "b")
        item(format, "斜体", #selector(menuToggleItalic), key: "i")
        item(format, "下划线", #selector(menuToggleUnderline), key: "u")
        item(format, "删除线", #selector(menuToggleStrike))
        format.addItem(.separator())
        item(format, "拷贝样式", #selector(menuCopyStyle), key: "c", mods: [.command, .option])
        item(format, "粘贴样式", #selector(menuPasteStyle), key: "v", mods: [.command, .option])
        item(format, "清除格式", #selector(menuClearFormatting))
        format.addItem(.separator())
        let alignParent = NSMenuItem(title: "文本对齐", action: nil, keyEquivalent: "")
        let alignMenu = NSMenu(title: "文本对齐")
        item(alignMenu, "左对齐", #selector(menuAlignLeft))
        item(alignMenu, "居中对齐", #selector(menuAlignCenter))
        item(alignMenu, "右对齐", #selector(menuAlignRight))
        item(alignMenu, "两端对齐", #selector(menuAlignJustify))
        alignParent.submenu = alignMenu
        format.addItem(alignParent)

        let view = submenu("视图")
        item(view, "切换原生编辑 / 微信预览", #selector(menuTogglePreview), key: "r", mods: [.command, .shift])
        item(view, "切换 Markdown 源码模式", #selector(menuToggleSource), key: "m", mods: [.command, .shift])
        view.addItem(.separator())
        item(view, "放大", #selector(menuZoomIn), key: "=")
        item(view, "缩小", #selector(menuZoomOut), key: "-")
        item(view, "实际大小（100%）", #selector(menuZoomReset), key: "0")
        view.addItem(.separator())
        item(view, "显示或隐藏左侧栏", #selector(menuToggleSidebar), key: "l", mods: [.command, .option])
        item(view, "显示或隐藏格式检查器", #selector(menuToggleInspector), key: "i", mods: [.command, .option])
        item(view, "专注写作模式", #selector(menuToggleFocus), key: "\\")
        item(view, "切换深色 / 浅色外观", #selector(menuToggleAppearance), key: "d", mods: [.command, .shift])

        let account = submenu("公众号")
        item(account, "账号与绑定…", #selector(accountFromMenu))
        item(account, "连接方式与 IP 白名单…", #selector(accountFromMenu))
        account.addItem(.separator())
        item(account, "编辑文章封面…", #selector(menuOpenCover))
        item(account, "推文排版体检…", #selector(menuOpenPreflight), key: "k", mods: [.command, .shift])
        item(account, "打开发行台…", #selector(menuOpenPublish), key: "p", mods: [.command, .shift])
        account.addItem(.separator())
        item(account, "微信后台组件说明…", #selector(menuOpenWechatTools))

        let ai = submenu("AI")
        item(ai, "唤起 AI 副总编…", #selector(openAICopilot), key: "j")
        if WorkspaceModel.codexApplication != nil {
            item(ai, "在 Codex 中继续", #selector(continueInCodex))
        }
        item(ai, "复制当前文稿给 AI", #selector(copyAIHandoff), key: "a", mods: [.command, .shift])
        item(ai, "复制 MCP 连接配置", #selector(copyMCPConfiguration))
        ai.addItem(.separator())
        item(ai, "AI 调用指南", #selector(aiGuide))

        let windows = submenu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windows.addItem(.separator())
        item(windows, "打开经典网页版窗口…", #selector(openClassicWebEditor))

        let help = submenu("帮助")
        item(help, "使用指南", #selector(userGuide))
        item(help, "AI 调用指南", #selector(aiGuide))
        return bar
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if sender === window {
            NSApp.terminate(nil)
            return false
        }
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !quitting else { return .terminateNow }
        if !workspace.editor.isDirty && !workspace.hasUnsavedChanges {
            quitting = true
            return .terminateNow
        }
        guard window.attachedSheet == nil else { return .terminateCancel }
        let alert = NSAlert()
        alert.messageText = "退出前是否保存当前修改？"
        alert.addButton(withTitle: "保存并退出")
        alert.addButton(withTitle: "不保存")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { [weak self] result in
            guard let self else {
                NSApp.reply(toApplicationShouldTerminate: true)
                return
            }
            switch result {
            case .alertFirstButtonReturn:
                Task {
                    let saved = await self.workspace.saveNow(auto: false)
                    self.quitting = saved
                    NSApp.reply(toApplicationShouldTerminate: saved)
                }
            case .alertSecondButtonReturn:
                self.quitting = true
                NSApp.reply(toApplicationShouldTerminate: true)
            default:
                NSApp.reply(toApplicationShouldTerminate: false)
            }
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        workspace.backend.stop()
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
