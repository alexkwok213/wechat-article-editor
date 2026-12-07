import AppKit
import SwiftUI
import WebKit

/// Bidirectional Swift <-> WKWebView bridge powering the unified WYSIWYG WeChat canvas.
@MainActor
final class WebCanvasBridge {
    weak var webView: WKWebView?
    weak var controller: EditorController?

    private(set) var isReady: Bool = false
    private(set) var latestMarkdown: String = ""
    var isEditingEnabled = true {
        didSet {
            guard oldValue != isEditingEnabled else { return }
            if !isEditingEnabled { pendingFind = false }
            if !isEditingEnabled, let webView, let window = webView.window,
               (window.firstResponder as? NSView)?.isDescendant(of: webView) == true {
                window.makeFirstResponder(nil)
            }
            webView?.isHidden = !isEditingEnabled
            syncEditingEnabled()
        }
    }
    private var pendingLoadPayload: [String: Any]?
    private var documentGeneration = 0
    private var pendingZoom: CGFloat = 1.0
    private var appliedZoom: CGFloat?
    private var pendingFind = false
    private var canEdit: Bool { isReady && isEditingEnabled }

    func attach(webView: WKWebView, controller: EditorController) {
        self.webView = webView
        self.controller = controller
        webView.isHidden = !isEditingEnabled
    }

    func detach() {
        self.webView = nil
        resetReadyForReload()
    }

    func resetReadyForReload() {
        self.isReady = false
        appliedZoom = nil
    }

    func syncMarkdownNow() async -> String {
        guard isReady, let webView else { return latestMarkdown }
        let generation = documentGeneration
        do {
            if let md = try await webView.evaluateJavaScript("window.wxNativeCanvas?.getMarkdown()") as? String,
               generation == documentGeneration {
                latestMarkdown = md
                return md
            }
        } catch {
            // Fall back to last synced markdown if JS evaluation fails transiently.
        }
        return latestMarkdown
    }

    func markReady() {
        isReady = true
        if let payload = pendingLoadPayload {
            pendingLoadPayload = nil
            callJS(method: "loadDocument", argument: payload)
        }
        setZoom(pendingZoom)
        syncEditingEnabled()
        if pendingFind { openFind() }
    }

    func updateLatestMarkdownFromJS(_ markdown: String) {
        latestMarkdown = markdown
    }

    func loadDocument(
        markdown: String,
        articleId: String,
        assets: [String],
        options: [String: Any],
        resetHistory: Bool = true
    ) {
        documentGeneration += 1
        latestMarkdown = markdown
        let payload: [String: Any] = [
            "markdown": markdown,
            "articleId": articleId,
            "assets": assets,
            "options": options,
            "resetHistory": resetHistory
        ]
        if isReady {
            callJS(method: "loadDocument", argument: payload)
        } else {
            pendingLoadPayload = payload
        }
    }

    func restyle(options: [String: Any]) {
        if var pending = pendingLoadPayload {
            pending["options"] = options
            pendingLoadPayload = pending
            return
        }
        guard isReady else { return }
        callJS(method: "restyle", argument: options)
    }

    func updateAssets(articleId: String, assets: [String]) {
        if var pending = pendingLoadPayload {
            pending["articleId"] = articleId
            pending["assets"] = assets
            pendingLoadPayload = pending
            return
        }
        guard isReady else { return }
        callJS(rawScript: "window.wxNativeCanvas?.updateAssets(\(Self.jsonString(articleId)), \(Self.jsonString(assets)));")
    }

    func exec(_ command: String) {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.exec(\(Self.jsonString(command)));")
    }

    func beginColorPicking() {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.beginColorPicking();")
    }

    func updateDocumentStyle(id: String, style: DocumentParagraphStyle, create: Bool) {
        guard canEdit else { return }
        var payload: [String: Any] = ["id": id, "name": style.name, "create": create]
        payload["size"] = style.size
        payload["after"] = style.after
        payload["color"] = style.color
        callJS(method: "updateDocumentStyle", argument: payload)
    }

    func applyParagraphStyle(_ style: String) {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.applyParagraphStyle(\(Self.jsonString(style)));")
    }

    func applyCustomPreset(_ preset: CustomStylePreset) {
        guard canEdit else { return }
        var dict: [String: Any] = [:]
        if let f = preset.font { dict["font"] = f }
        if let s = preset.size { dict["size"] = s }
        if let c = preset.color { dict["color"] = c }
        if let bg = preset.bg { dict["bg"] = bg }
        if let b = preset.bold { dict["bold"] = b }
        if let i = preset.italic { dict["italic"] = i }
        if let u = preset.underline { dict["underline"] = u }
        if let st = preset.strike { dict["strike"] = st }
        callJS(method: "applyCustomPreset", argument: dict)
    }

    func insertMarkdown(_ markdown: String) {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.insertMarkdown(\(Self.jsonString(markdown)));")
    }

    func insertImage(_ name: String) {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.insertImage(\(Self.jsonString(name)));")
    }

    func completeImageDrop(_ dropID: String, names: [String]) async -> Bool {
        guard isReady, let webView else { return false }
        let script = "window.wxNativeCanvas?.completeImageDrop(\(Self.jsonString(dropID)), \(Self.jsonString(names)))"
        return (try? await webView.evaluateJavaScript(script)) as? Bool == true
    }

    func setLink(href: String, label: String) {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.setLink(\(Self.jsonString(href)), \(Self.jsonString(label)));")
    }

    func undo() {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.undo();")
    }

    func redo() {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.redo();")
    }

    func moveBlock(up: Bool) {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.moveBlock(\(up ? "\"up\"" : "\"down\""));")
    }

    func duplicateBlock() {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.duplicateBlock();")
    }

    func deleteBlock() {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.deleteBlock();")
    }

    func copyFormat() {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.copyFormat();")
    }

    func pasteFormat() {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.pasteFormat();")
    }

    func scrollToPos(_ pos: Int) {
        guard canEdit else { return }
        callJS(rawScript: "window.wxNativeCanvas?.scrollToPos(\(pos));")
    }

    func setZoom(_ zoom: CGFloat) {
        pendingZoom = zoom
        guard isReady, appliedZoom != zoom else { return }
        appliedZoom = zoom
        callJS(rawScript: "window.wxNativeCanvas?.setZoom(\(String(format: "%.3f", Double(zoom))));")
    }

    func openFind() {
        guard isEditingEnabled else { return }
        pendingFind = !isReady
        guard isReady else { return }
        if let webView { webView.window?.makeFirstResponder(webView) }
        callJS(rawScript: "window.wxNativeCanvas?.openFind();")
    }

    func focusEditor() {
        guard canEdit else { return }
        if let webView { webView.window?.makeFirstResponder(webView) }
        callJS(rawScript: "window.wxNativeCanvas?.focusEditor();")
    }

    private func syncEditingEnabled() {
        guard isReady else { return }
        callJS(rawScript: "window.wxNativeCanvas?.setEditingEnabled(\(isEditingEnabled));")
    }

    private func callJS(method: String, argument: Any) {
        callJS(rawScript: "window.wxNativeCanvas?.\(method)(\(Self.jsonString(argument)));")
    }

    private func callJS(rawScript: String) {
        webView?.evaluateJavaScript(rawScript, completionHandler: nil)
    }

    private static func jsonString(_ value: Any) -> String {
        if let s = value as? String {
            if let data = try? JSONSerialization.data(withJSONObject: [s]),
               let arr = String(data: data, encoding: .utf8),
               arr.count >= 2 {
                return String(arr.dropFirst().dropLast())
            }
            return "\"\""
        }
        guard JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let str = String(data: data, encoding: .utf8) else {
            return "null"
        }
        return str
    }
}

final class EditorCanvasWebView: WKWebView {
    // AppKit asks the hit view, so the SwiftUI hosting view's policy does not cover the canvas.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// Embedded WKWebView rendering the exact WeChat article layout (lib/article.mjs) with live TipTap in-place editing.
struct WebCanvasRepresentable: NSViewRepresentable {
    @ObservedObject var controller: EditorController
    let backend: BackendClient
    var zoom: CGFloat
    var isEditingEnabled: Bool

    func makeCoordinator() -> Coordinator {
        Coordinator(controller: controller)
    }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let contentController = WKUserContentController()
        contentController.add(WeakScriptMessageHandler(target: context.coordinator), name: "wxCanvas")
        config.userContentController = contentController

        let webView = EditorCanvasWebView(frame: .zero, configuration: config)
        webView.setValue(false, forKey: "drawsBackground")
        webView.navigationDelegate = context.coordinator

        let bridge = WebCanvasBridge()
        bridge.isEditingEnabled = isEditingEnabled
        bridge.attach(webView: webView, controller: controller)
        context.coordinator.bridge = bridge
        controller.attachWebBridge(bridge)
        context.coordinator.loadCanvas(in: webView, backend: backend)
        return webView
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        context.coordinator.bridge?.isEditingEnabled = isEditingEnabled
        context.coordinator.bridge?.setZoom(zoom)
        let desiredOrigin = backend.baseURL.map { "\($0.absoluteString)#\(backend.desktopToken)" }
        if let desiredOrigin, !backend.desktopToken.isEmpty, context.coordinator.loadedOrigin != desiredOrigin {
            context.coordinator.loadCanvas(in: webView, backend: backend)
        }
    }

    static func dismantleNSView(_ nsView: WKWebView, coordinator: Coordinator) {
        nsView.configuration.userContentController.removeScriptMessageHandler(forName: "wxCanvas")
        coordinator.bridge?.detach()
        coordinator.controller.detachWebBridge()
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        let controller: EditorController
        var bridge: WebCanvasBridge?
        var loadedOrigin: String? = nil

        init(controller: EditorController) {
            self.controller = controller
        }

        func loadCanvas(in webView: WKWebView, backend: BackendClient) {
            guard let baseURL = backend.baseURL, !backend.desktopToken.isEmpty else { return }
            let originKey = "\(baseURL.absoluteString)#\(backend.desktopToken)"
            if loadedOrigin != nil && loadedOrigin != originKey {
                bridge?.resetReadyForReload()
            }
            loadedOrigin = originKey
            let store = webView.configuration.websiteDataStore.httpCookieStore
            let host = baseURL.host ?? "127.0.0.1"
            var cookies: [HTTPCookie] = []
            if let c1 = HTTPCookie(properties: [
                .domain: host,
                .path: "/",
                .name: "wxdesktop",
                .value: backend.desktopToken
            ]) {
                cookies.append(c1)
            }
            if !backend.sessionCookie.isEmpty {
                let parts = backend.sessionCookie.split(separator: "=", maxSplits: 1)
                if parts.count == 2, let c2 = HTTPCookie(properties: [
                    .domain: host,
                    .path: "/",
                    .name: String(parts[0]),
                    .value: String(parts[1])
                ]) {
                    cookies.append(c2)
                }
            }
            let canvasURL = baseURL.appendingPathComponent("canvas.html")
            let group = DispatchGroup()
            for cookie in cookies {
                group.enter()
                store.setCookie(cookie) { group.leave() }
            }
            group.notify(queue: .main) {
                webView.load(URLRequest(url: canvasURL))
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "wxCanvas",
                  let dict = message.body as? [String: Any],
                  let type = dict["type"] as? String else { return }
            Task { @MainActor in
                switch type {
                case "ready":
                    self.bridge?.markReady()
                case "contentChanged":
                    let md = (dict["markdown"] as? String) ?? ""
                    let wc = (dict["wordCount"] as? Int) ?? 0
                    let canUndo = (dict["canUndo"] as? Bool) ?? false
                    let canRedo = (dict["canRedo"] as? Bool) ?? false
                    self.bridge?.updateLatestMarkdownFromJS(md)
                    self.controller.handleWebContentChanged(markdown: md, wordCount: wc, canUndo: canUndo, canRedo: canRedo)
                case "selectionChanged":
                    self.controller.handleWebSelectionChanged(dict)
                case "documentStyles":
                    let raw = dict["styles"] as? [String: [String: Any]] ?? [:]
                    let styles = raw.compactMapValues { entry -> DocumentParagraphStyle? in
                        guard let name = entry["name"] as? String else { return nil }
                        return DocumentParagraphStyle(name: name, size: entry["size"] as? Int,
                                                      after: entry["after"] as? Int, color: entry["color"] as? String)
                    }
                    if self.controller.documentStyles != styles { self.controller.documentStyles = styles }
                case "outlineChanged":
                    let rawList = (dict["headings"] as? [[String: Any]]) ?? []
                    let list: [OutlineHeading] = rawList.enumerated().map { idx, item in
                        OutlineHeading(
                            id: (item["id"] as? Int) ?? idx,
                            level: (item["level"] as? Int) ?? 2,
                            text: (item["text"] as? String) ?? "",
                            location: (item["location"] as? Int) ?? 0
                        )
                    }
                    if self.controller.headings != list { self.controller.headings = list }
                    let active = dict["activePos"] as? Int ?? -1
                    if self.controller.activeHeadingLocation != active { self.controller.activeHeadingLocation = active }
                case "painterChanged":
                    self.controller.formatPainterActive = (dict["active"] as? Bool) ?? false
                    self.controller.formatPainterLocked = (dict["locked"] as? Bool) ?? false
                case "requestCommand":
                    if let cmd = dict["cmd"] as? String {
                        self.controller.onWebCommand?(cmd)
                    }
                case "uploadImages":
                    let files = (dict["files"] as? [[String: Any]] ?? []).compactMap { file -> (Data, String)? in
                        guard let dataURL = file["dataUrl"] as? String, let comma = dataURL.firstIndex(of: ","),
                              let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])) else { return nil }
                        return (data, file["name"] as? String ?? "image.png")
                    }
                    if let dropID = dict["dropId"] as? String, let articleID = dict["articleId"] as? String {
                        self.controller.onUploadImageRow?(articleID, dropID, files)
                    } else {
                        for (data, name) in files {
                            self.controller.onUploadImageData?(data, name)
                        }
                    }
                default:
                    break
                }
            }
        }
    }

    private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
        weak var target: WKScriptMessageHandler?
        init(target: WKScriptMessageHandler) { self.target = target }
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            target?.userContentController(userContentController, didReceive: message)
        }
    }
}
