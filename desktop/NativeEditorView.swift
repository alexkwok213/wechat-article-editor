import AppKit
import Combine
import SwiftUI
import UniformTypeIdentifiers
import WebKit

struct WechatPreviewWebView: NSViewRepresentable {
    let html: String

    final class Coordinator {
        var lastHTML: String?
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> WKWebView {
        let web = WKWebView(frame: .zero)
        web.setValue(false, forKey: "drawsBackground")
        return web
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        guard context.coordinator.lastHTML != html else { return }
        context.coordinator.lastHTML = html
        let wrapped = """
        <!doctype html>
        <html lang="zh-CN">
        <head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>
        body { margin: 0; padding: 26px 16px 40px; background: #f0efea; font-family: -apple-system, "PingFang SC", sans-serif; -webkit-font-smoothing: antialiased; }
        .phone { max-width: 396px; margin: 0 auto; background: #fcfbf8; color: #1c1917; border-radius: 28px; border: 1px solid rgba(28,25,23,.08); box-shadow: 0 18px 48px rgba(0,0,0,.09); overflow: hidden; }
        .phone-chrome { display: flex; align-items: center; justify-content: space-between; padding: 12px 20px 10px; font-size: 11px; font-weight: 600; color: rgba(28,25,23,.48); border-bottom: 1px solid rgba(28,25,23,.06); }
        .phone-body { padding: 20px 18px 28px; }
        @media (prefers-color-scheme: dark) {
          body { background: #141414; }
          .phone { box-shadow: 0 20px 54px rgba(0,0,0,.52); border-color: rgba(255,255,255,.10); }
        }
        </style></head>
        <body><div class="phone"><div class="phone-chrome"><span>9:41</span><span>微信手机预览</span><span>•••</span></div><div class="phone-body">\(html)</div></div></body>
        </html>
        """
        webView.loadHTMLString(wrapped, baseURL: nil)
    }
}

@MainActor
final class WorkspaceModel: ObservableObject {
    let backend: BackendClient
    let editor = EditorController()

    @Published var articles: [ArticleSummary] = []
    @Published var selectedArticleId: String?
    @Published var searchQuery: String = ""
    @Published var currentDoc: ArticleDocument = ArticleDocument(
        id: "",
        title: "未命名文章",
        markdown: ""
    )
    @Published var sourceMarkdown: String = ""
    @Published var saveStatus: String = "正在连接本地服务…"
    @Published var lastSaveError: String? = nil
    @Published var editorMode: Int = 0 {     // 0 = WebKit 画布, 1 = Markdown 源码, 2 = 微信预览
        didSet { editor.webBridge?.isEditingEnabled = editorMode == 0 }
    }
    @Published var previewHTML: String = ""
    @Published var previewError: String?
    private var previewRequest = 0
    @Published var zoom: CGFloat = 1.0
    @Published var mobileViewport: Bool = false
    @Published var showLeftSidebar: Bool = true
    @Published var showRightInspector: Bool = true
    @Published var focusMode: Bool = false
    private var sidebarsBeforeFocus = (left: true, right: true)
    @Published var templateTab = 2
    @Published var leftTab: Int = 1          // 0 = 大纲, 1 = 文稿, 2 = 模板, 3 = 图片, 4 = 收藏
    @Published var rightTab: Int = 0         // 0 = 格式, 1 = 文稿
    @Published var imageCache: [String: NSImage] = [:]
    @Published var toastMessage: String?
    @Published var isSyncingDraft: Bool = false
    @Published var hasUnsavedChanges: Bool = false
    private var isLoadingArticle: Bool = false
    private var isSaving: Bool = false
    private var isImportingMarkdown = false
    private var pendingSaveAfterCurrent: Bool = false
    private var saveWaiters: [CheckedContinuation<Bool, Never>] = []
    private var editGeneration = 0
    private var articleOpenRequest = 0
    private var modeRequest = 0

    // Full parity state
    @Published var catalog: CatalogResponse?
    @Published var account: AccountInfo?
    @Published var prefs: EditorPrefs = EditorPrefs()
    @Published var remoteStatus: WechatActionResult?

    // Cloud WeChat lists
    @Published var cloudDrafts: [WechatDraftItem] = []
    @Published var cloudDraftTotal: Int = 0
    @Published var cloudDraftNextOffset: Int?
    @Published var cloudDraftsError: String?

    @Published var cloudPublished: [WechatPublishedArticle] = []
    @Published var cloudPublishedTotal: Int = 0
    @Published var cloudPublishedNextOffset: Int?
    @Published var cloudPublishedError: String?

    @Published var cloudMaterials: [WechatMaterialItem] = []
    @Published var cloudMaterialNextOffset: Int?
    @Published var cloudMaterialsError: String?

    @Published var cloudVideos: [WechatMaterialItem] = []
    @Published var cloudVideoTotal: Int = 0
    @Published var cloudVideoNextOffset: Int?
    @Published var cloudVideosError: String?

    // Native modal sheets
    @Published var showCoverSheet: Bool = false
    @Published var showPublishSheet: Bool = false
    @Published var showPreflightSheet: Bool = false
    @Published var showHyperlinkSheet: Bool = false
    @Published var showWechatToolsSheet: Bool = false
    @Published var showHistorySheet: Bool = false
    @Published var showAISheet: Bool = false
    @Published var showBlueprintSheet: Bool = false
    @Published var hasExternalConflict: Bool = false

    var onAccountSettings: (() -> Void)?
    var onServiceReady: (() -> Void)?
    var onServiceError: ((String) -> Void)?
    var onExportTextFile: ((String, String) -> Void)?

    private var saveTask: Task<Void, Never>?
    private var toastTask: Task<Void, Never>?
    private var prefsSaveTask: Task<Void, Never>?
    private var imageRowUploadTask: Task<Void, Never>?
    private var isUploadingImageRow = false
    private var editorCancellable: AnyCancellable?

    var filteredArticles: [ArticleSummary] {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return articles }
        return articles.filter { $0.displayTitle.localizedCaseInsensitiveContains(q) }
    }

    var currentSnapshots: [DocSnapshot] {
        let key = currentDoc.id.isEmpty ? "draft" : currentDoc.id
        return prefs.snapshots?[key] ?? []
    }

    init(backend: BackendClient = BackendClient()) {
        self.backend = backend
        editorCancellable = editor.objectWillChange.sink { [weak self] _ in
            self?.objectWillChange.send()
        }
        editor.onContentChange = { [weak self] in
            self?.scheduleAutoSave()
        }
        editor.onSpacingChange = { [weak self] ls, ps in
            guard let self else { return }
            let lhStr: String
            switch ls {
            case ..<6: lhStr = "1.25"
            case ..<9: lhStr = "1.5"
            case ..<12: lhStr = "1.75"
            case ..<17: lhStr = "2"
            default: lhStr = "2.5"
            }
            let gapChoices: [CGFloat] = [0, 4, 8, 12, 16, 24, 32]
            let nearestGap = gapChoices.min(by: { abs($0 - ps) < abs($1 - ps) }) ?? 16
            self.currentDoc.lineHeight = lhStr
            self.currentDoc.paragraphGap = "\(Int(nearestGap))"
            self.editor.restyleDocument(theme: self.activeTheme, webOptions: self.webRenderOptions) { [weak self] src in self?.imageCache[src] }
            self.scheduleAutoSave()
        }
        editor.onWebCommand = { [weak self] cmd in
            guard let self else { return }
            switch cmd {
            case "image":
                self.pickAndUploadImage()
            case "link":
                self.showHyperlinkSheet = true
            case "exportMarkdown":
                Task { await self.exportMarkdownFile() }
            case "togglePreview":
                Task { await self.togglePreviewMode() }
            case "effect":
                self.openComponentLibrary()
            case "wechat":
                self.showWechatToolsSheet = true
            case "tpl:cta":
                let tpl = (self.prefs.footerTemplate ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !tpl.isEmpty {
                    self.appendFooterTemplate()
                } else {
                    self.insertMarkdownBlock(":::engage\n如果这篇文章对你有启发，欢迎点赞、在看或转发给身边的朋友。\n:::")
                    self.showToast("已插入文末互动引导")
                }
            default:
                if cmd.hasPrefix("effect:") {
                    let effId = String(cmd.dropFirst("effect:".count))
                    if let eff = self.catalog?.effects.first(where: { $0.id == effId }) {
                        self.insertCatalogEffect(eff)
                    }
                }
            }
        }
        editor.onUploadImageData = { [weak self] data, filename in
            guard let self else { return }
            Task { await self.uploadAndInsertImage(data: data, filename: filename, setAsCover: false) }
        }
        editor.onUploadImageRow = { [weak self] articleID, dropID, files in
            guard let self else { return }
            let previous = self.imageRowUploadTask
            self.imageRowUploadTask = Task { [weak self] in
                await previous?.value
                await self?.uploadImageRow(articleID: articleID, dropID: dropID, files: files)
            }
        }
        backend.onUnexpectedTermination = { [weak self] in
            guard let self else { return }
            if self.editorMode == 0 {
                self.sourceMarkdown = self.editor.exportMarkdown()
                self.editorMode = 1
            }
            self.saveStatus = "本地服务已停止"
            self.onServiceError?("本地服务已停止。请重新打开公众号编辑器。")
        }
    }

    func showToast(_ message: String) {
        toastTask?.cancel()
        toastMessage = message
        toastTask = Task {
            try? await Task.sleep(nanoseconds: 2_800_000_000)
            guard !Task.isCancelled else { return }
            toastMessage = nil
        }
    }

    func bootstrap() async {
        do {
            try await backend.start()
            saveStatus = "已连接本机文稿库"
            async let loadedCatalog = try? backend.getCatalog()
            async let loadedAccount = try? backend.getAccount()
            async let loadedPrefs = backend.getPrefs()
            async let loadedArticles = backend.listArticles()

            catalog = await loadedCatalog
            account = await loadedAccount
            prefs = await loadedPrefs
            articles = try await loadedArticles

            if let lastId = prefs.lastArticleId, articles.contains(where: { $0.id == lastId }) {
                await openArticle(id: lastId)
            } else if let first = articles.first {
                await openArticle(id: first.id)
            } else {
                await createNewArticle()
            }
            onServiceReady?()
        } catch {
            saveStatus = "服务未就绪"
            onServiceError?(error.localizedDescription)
        }
    }

    // MARK: - Mode Switching (Native Rich / Markdown Source / WeChat Preview)

    var activeTheme: WechatRenderTheme {
        WechatRenderTheme.from(
            template: currentDoc.template,
            accentColor: currentDoc.accentColor,
            font: currentDoc.font,
            layout: currentDoc.layout,
            lineHeight: currentDoc.lineHeight,
            paragraphGap: currentDoc.paragraphGap,
            letterSpacing: currentDoc.letterSpacing,
            firstIndent: currentDoc.firstIndent,
            sidePadding: currentDoc.sidePadding
        )
    }

    var webRenderOptions: [String: Any] {
        [
            "htmlStyle": currentDoc.htmlStyle ?? [:],
            "template": currentDoc.template ?? WechatThemePreset.garden.rawValue,
            "accentColor": currentDoc.accentColor ?? "",
            "font": currentDoc.font ?? WechatFontId.pingfang.rawValue,
            "layout": currentDoc.layout ?? "standard",
            "lineHeight": currentDoc.lineHeight ?? "",
            "paragraphGap": currentDoc.paragraphGap ?? "",
            "letterSpacing": currentDoc.letterSpacing ?? "",
            "firstIndent": currentDoc.firstIndent ?? "",
            "sidePadding": currentDoc.sidePadding ?? "",
            "outputMode": currentDoc.outputMode ?? ""
        ]
    }

    func switchEditorMode(to nextMode: Int) async {
        modeRequest += 1
        let request = modeRequest
        guard nextMode != editorMode else { return }
        if editorMode == 0 {
            let articleID = currentDoc.id
            let md = await editor.flushPendingWebSync()
            guard request == modeRequest, articleID == currentDoc.id else { return }
            if md != currentDoc.markdown { scheduleAutoSave() }
            currentDoc.markdown = md
            sourceMarkdown = md
        } else if editorMode == 1 {
            currentDoc.markdown = sourceMarkdown
        }
        editorMode = nextMode
        if nextMode == 0 {
            if editor.exportMarkdown() != currentDoc.markdown {
                editor.loadMarkdown(
                    currentDoc.markdown,
                    theme: activeTheme,
                    articleId: currentDoc.id,
                    assets: currentDoc.assets ?? [],
                    webOptions: webRenderOptions,
                    resetHistory: false
                ) { [weak self] src in self?.imageCache[src] }
            } else {
                editor.restyleDocument(theme: activeTheme, webOptions: webRenderOptions) { [weak self] src in self?.imageCache[src] }
            }
            editor.webBridge?.focusEditor()
        } else if nextMode == 1 {
            sourceMarkdown = currentDoc.markdown
        } else if nextMode == 2 {
            await refreshPreview()
        }
    }

    func currentMarkdownForInspection() -> String {
        if editorMode == 1 { return sourceMarkdown }
        if editorMode == 2 { return currentDoc.markdown }
        return editor.exportMarkdown()
    }

    func togglePreviewMode() async {
        await switchEditorMode(to: editorMode == 2 ? 0 : 2)
    }

    func toggleFocusMode() {
        focusMode.toggle()
        if focusMode {
            sidebarsBeforeFocus = (showLeftSidebar, showRightInspector)
            showLeftSidebar = false
            showRightInspector = false
        } else {
            showLeftSidebar = sidebarsBeforeFocus.left
            showRightInspector = sidebarsBeforeFocus.right
        }
    }

    // MARK: - Article CRUD

    private func flushPendingSaveBeforeSwitch() async -> Bool {
        saveTask?.cancel()
        saveTask = nil
        guard !currentDoc.id.isEmpty else { return true }
        if editorMode == 0, editor.webBridge != nil, await editor.flushPendingWebSync() != currentDoc.markdown {
            return await saveNow(auto: true)
        }
        if hasUnsavedChanges || editor.isDirty || isSaving {
            return await saveNow(auto: true)
        }
        return true
    }

    func pickAndImportMarkdown() {
        let panel = NSOpenPanel()
        panel.title = "导入本地 Markdown 推文"
        panel.allowedContentTypes = ["md", "markdown"].compactMap { UTType(filenameExtension: $0) } + [.plainText]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.directoryURL = backend.workspaceRoot
        if panel.runModal() == .OK, let url = panel.url {
            Task { await importMarkdownFile(url: url) }
        }
    }

    func importMarkdownFile(url: URL) async {
        guard ["md", "markdown"].contains(url.pathExtension.lowercased()) else {
            showToast("请选择 .md 或 .markdown 文件")
            return
        }
        guard !isImportingMarkdown else { return }
        isImportingMarkdown = true
        defer { isImportingMarkdown = false }
        guard await flushPendingSaveBeforeSwitch() else { return }
        showToast("正在导入推文及本地配图…")
        do {
            let imported = try await backend.importMarkdown(filePath: url.path, author: currentDoc.author)
            searchQuery = ""
            articles = (try? await backend.listArticles()) ?? articles
            if currentDoc.id == imported.id {
                await refreshExternalChanges()
            } else {
                await openArticle(id: imported.id)
            }
            let imgCount = imported.assets?.count ?? 0
            showToast("已导入「\(imported.title)」（含 \(imgCount) 张配图）")
        } catch {
            showToast("导入推文失败：\(error.localizedDescription)")
        }
    }

    func createNewArticle(from starter: ArticleTemplate? = nil) async {
        guard await flushPendingSaveBeforeSwitch() else { return }
        let fresh = ArticleDocument(
            id: "",
            title: starter?.name ?? "未命名文章",
            author: currentDoc.author ?? "",
            digest: "",
            markdown: starter?.markdown ?? "",
            template: starter?.theme ?? currentDoc.template ?? WechatThemePreset.garden.rawValue,
            font: starter?.font ?? currentDoc.font ?? WechatFontId.sans.rawValue,
            layout: starter?.layout ?? currentDoc.layout ?? "standard"
        )
        do {
            let created = try await backend.saveArticle(fresh)
            isLoadingArticle = true
            previewHTML = ""
            currentDoc = created
            selectedArticleId = created.id
            sourceMarkdown = created.markdown
            imageCache.removeAll()
            remoteStatus = nil
            editor.loadMarkdown(
                created.markdown,
                theme: activeTheme,
                articleId: created.id,
                assets: created.assets ?? [],
                webOptions: webRenderOptions
            )
            hasUnsavedChanges = false
            isLoadingArticle = false
            articles = (try? await backend.listArticles()) ?? articles
            persistLastArticleId(created.id)
            if editorMode == 2 { await refreshPreview() }
            saveStatus = "已新建文稿"
            showToast("已新建文稿")
        } catch {
            isLoadingArticle = false
            showToast("新建失败：\(error.localizedDescription)")
        }
    }

    func openArticle(id: String) async {
        articleOpenRequest += 1
        let request = articleOpenRequest
        let previousID = currentDoc.id
        guard id != previousID else { return }
        do {
            let doc = try await backend.loadArticle(id: id)
            guard request == articleOpenRequest, currentDoc.id == previousID,
                  await flushPendingSaveBeforeSwitch(),
                  request == articleOpenRequest, currentDoc.id == previousID else { return }
            await displayArticle(doc)
        } catch {
            guard request == articleOpenRequest, currentDoc.id == previousID else { return }
            saveStatus = "打开失败：\(error.localizedDescription)"
        }
    }

    func openSavedManuscript(_ file: URL, in root: URL) async {
        let folder = file.deletingLastPathComponent()
        let topic = folder.deletingLastPathComponent()
        guard file.isFileURL, file.lastPathComponent == "文稿.json", folder.lastPathComponent == "公众号编辑器",
              topic.deletingLastPathComponent().resolvingSymlinksInPath().path == root.resolvingSymlinksInPath().path else {
            showToast("请选择当前文稿库中的公众号编辑器文稿")
            return
        }
        let id = topic.lastPathComponent
        if currentDoc.id == id {
            await refreshExternalChanges()
            return
        }
        let previousID = currentDoc.id
        do {
            let target = try await backend.loadArticle(id: id)
            guard currentDoc.id == previousID, !hasExternalConflict,
                  await flushPendingSaveBeforeSwitch(), currentDoc.id == previousID else {
                showToast("当前修改需先保存，新稿已在文稿库中")
                return
            }
            await displayArticle(target)
            articles = (try? await backend.listArticles()) ?? articles
        } catch { showToast("读取文稿失败：\(error.localizedDescription)") }
    }

    func refreshExternalChanges() async {
        let id = currentDoc.id
        let revision = currentDoc.revision
        let linked = currentDoc.source != nil
        guard !id.isEmpty, !isUploadingImageRow else { return }
        if !linked {
            guard let summaries = try? await backend.listArticles() else { return }
            if articles != summaries { articles = summaries }
            guard summaries.first(where: { $0.id == id })?.revision != revision else { return }
        }
        guard currentDoc.id == id, currentDoc.revision == revision, !isLoadingArticle,
              !hasUnsavedChanges, !isSaving, !editor.isDirty, !hasExternalConflict else { return }
        let generation = editGeneration
        guard let latest = try? await backend.loadArticle(id: id) else { return }
        if latest.revision != revision, editorMode == 0, await editor.flushPendingWebSync() != currentDoc.markdown { return }
        guard !Task.isCancelled, currentDoc.id == id, currentDoc.revision == revision, editGeneration == generation,
              !hasUnsavedChanges, !isSaving, !isUploadingImageRow, !editor.isDirty, !hasExternalConflict else { return }
        if latest.revision == revision {
            if latest.htmlStyle != currentDoc.htmlStyle || latest.template != currentDoc.template {
                currentDoc.htmlStyle = latest.htmlStyle
                currentDoc.template = latest.template
                refreshPreviewIfVisible()
                saveStatus = articleSavedStatus
            }
            if latest.sourceUnavailable != currentDoc.sourceUnavailable {
                currentDoc.sourceUnavailable = latest.sourceUnavailable
                saveStatus = articleSavedStatus
            }
            return
        }
        await displayArticle(latest)
        if linked { articles = (try? await backend.listArticles()) ?? articles }
        showToast("已载入外部更新的文稿")
    }

    private var articleSavedStatus: String {
        if currentDoc.sourceUnavailable == true { return "原 Markdown 暂不可用" }
        if currentDoc.template == "html", currentDoc.htmlStyle != nil { return "已关联 Markdown 和 HTML 排版" }
        return currentDoc.source != nil ? "已关联原 Markdown" : "已保存到本机"
    }

    private func displayArticle(_ doc: ArticleDocument) async {
        isLoadingArticle = true
        previewHTML = ""
        currentDoc = doc
        selectedArticleId = doc.id
        sourceMarkdown = doc.markdown
        imageCache.removeAll()
        remoteStatus = nil
        editor.loadMarkdown(
            doc.markdown,
            theme: activeTheme,
            articleId: doc.id,
            assets: doc.assets ?? [],
            webOptions: webRenderOptions
        ) { [weak self] src in
            self?.imageCache[src]
        }
        hasUnsavedChanges = false
        lastSaveError = nil
        isLoadingArticle = false
        persistLastArticleId(doc.id)
        saveStatus = articleSavedStatus
        if editorMode == 2 { await refreshPreview() }
        if let assetNames = doc.assets, !assetNames.isEmpty {
            let targetId = doc.id
            Task {
                for name in assetNames {
                    if let img = await backend.loadAssetImage(articleId: targetId, name: name) {
                        guard self.currentDoc.id == targetId else { return }
                        self.imageCache[name] = img
                        self.editor.updateImage(src: name, image: img)
                    }
                }
            }
        }
    }

    func duplicateArticle(id: String, title: String) async {
        do {
            let copy = try await backend.duplicateArticle(id: id, title: "\(title)（副本）")
            articles = (try? await backend.listArticles()) ?? articles
            await openArticle(id: copy.id)
            showToast("已创建文稿副本")
        } catch {
            showToast("复制失败：\(error.localizedDescription)")
        }
    }

    func deleteArticle(id: String, title: String) async {
        let alert = NSAlert()
        alert.messageText = "确定删除文稿「\(title)」及其素材吗？"
        alert.informativeText = "删除后无法恢复。"
        alert.addButton(withTitle: "删除")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do {
            try await backend.deleteArticle(id: id)
            articles = (try? await backend.listArticles()) ?? []
            if currentDoc.id == id {
                if let first = articles.first {
                    await openArticle(id: first.id)
                } else {
                    await createNewArticle()
                }
            }
            showToast("已删除文稿")
        } catch {
            showToast("删除失败：\(error.localizedDescription)")
        }
    }

    func scheduleAutoSave() {
        guard !isLoadingArticle else { return }
        editGeneration += 1
        hasUnsavedChanges = true
        saveStatus = "尚未保存"
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(nanoseconds: 1_200_000_000)
            guard !Task.isCancelled else { return }
            saveTask = nil
            await saveNow(auto: true)
        }
    }

    @discardableResult
    func saveNow(auto: Bool = false) async -> Bool {
        guard !currentDoc.id.isEmpty else { return false }
        if isSaving || isUploadingImageRow {
            pendingSaveAfterCurrent = true
            return await withCheckedContinuation { saveWaiters.append($0) }
        }
        isSaving = true
        var success = false
        defer {
            isSaving = false
            let waiters = saveWaiters
            saveWaiters.removeAll()
            for waiter in waiters { waiter.resume(returning: success) }
        }

        var currentAuto = auto
        while true {
            pendingSaveAfterCurrent = false
            saveTask?.cancel()
            saveTask = nil
            if editorMode == 0 {
                await editor.flushPendingWebSync()
            }
            let generation = editGeneration
            currentDoc.markdown = currentMarkdownForInspection()
            sourceMarkdown = currentDoc.markdown
            saveStatus = currentAuto ? "正在自动保存…" : "正在保存…"
            do {
                let saved = try await backend.saveArticle(currentDoc)
                if generation != editGeneration {
                    currentDoc.revision = saved.revision
                    currentAuto = true
                    continue
                }
                isLoadingArticle = true
                currentDoc = saved
                isLoadingArticle = false
                editor.isDirty = false
                hasUnsavedChanges = false
                hasExternalConflict = false
                lastSaveError = nil
                saveStatus = saved.source != nil ? articleSavedStatus : (currentAuto ? "已自动保存" : "已保存到本机")
                articles = (try? await backend.listArticles()) ?? articles
                if generation != editGeneration {
                    currentAuto = true
                    continue
                }
                if !currentAuto {
                    saveSnapshot(silent: true)
                } else {
                    saveAutoSnapshotIfNeeded()
                }
                success = true
            } catch {
                success = false
                let nsErr = error as NSError
                lastSaveError = nsErr.localizedDescription
                if nsErr.code == 409 || nsErr.localizedDescription.contains("版本已变更") {
                    hasExternalConflict = true
                    saveStatus = "文稿存在外部更新冲突"
                } else {
                    saveStatus = "保存失败"
                }
                break
            }
            if !pendingSaveAfterCurrent { break }
            currentAuto = true
        }
        return success
    }

    func saveConflictAsCopy() async {
        if editorMode == 0 {
            await editor.flushPendingWebSync()
        }
        let md = currentMarkdownForInspection()
        let copy = ArticleDocument(
            id: "",
            title: (currentDoc.title.isEmpty ? "未命名文章" : currentDoc.title) + "（本地修改副本）",
            author: currentDoc.author,
            digest: currentDoc.digest,
            markdown: md,
            template: currentDoc.template,
            font: currentDoc.font,
            layout: currentDoc.layout,
            lineHeight: currentDoc.lineHeight,
            paragraphGap: currentDoc.paragraphGap,
            letterSpacing: currentDoc.letterSpacing,
            accentColor: currentDoc.accentColor,
            firstIndent: currentDoc.firstIndent,
            sidePadding: currentDoc.sidePadding,
            outputMode: currentDoc.outputMode,
            sourceUrl: currentDoc.sourceUrl,
            comments: currentDoc.comments
        )
        do {
            let created = try await backend.saveArticle(copy)
            hasExternalConflict = false
            articles = (try? await backend.listArticles()) ?? articles
            await openArticle(id: created.id)
            showToast("已另存为新稿：\(created.title)")
        } catch {
            showToast("另存失败：\(error.localizedDescription)")
        }
    }

    func reloadFromDiskAfterConflict() async {
        let id = currentDoc.id
        guard !id.isEmpty else { return }
        articleOpenRequest += 1
        let request = articleOpenRequest
        let generation = editGeneration
        do {
            let doc = try await backend.loadArticle(id: id)
            guard request == articleOpenRequest, currentDoc.id == id, editGeneration == generation else { return }
            saveTask?.cancel()
            saveTask = nil
            hasExternalConflict = false
            await displayArticle(doc)
            showToast("已载入磁盘最新版本")
        } catch {
            showToast("打开失败：\(error.localizedDescription)")
        }
    }

    func addCustomColor(_ hex: String) {
        let clean = hex.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard clean.range(of: #"^#[0-9a-f]{6}$"#, options: .regularExpression) != nil else { return }
        var list = (prefs.customColors ?? []).filter { $0.lowercased() != clean }
        list.insert(clean, at: 0)
        prefs.customColors = Array(list.prefix(12))
        scheduleSavePrefs()
        showToast("已加入自存色卡：\(clean.uppercased())")
    }

    func removeCustomColor(_ hex: String) {
        prefs.customColors = (prefs.customColors ?? []).filter { $0.lowercased() != hex.lowercased() }
        scheduleSavePrefs()
    }

    func addCustomPreset(name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let preset = editor.captureCurrentStylePreset(name: trimmed.isEmpty ? "样式 \((prefs.customPresets?.count ?? 0) + 1)" : trimmed)
        var list = prefs.customPresets ?? []
        list.insert(preset, at: 0)
        prefs.customPresets = Array(list.prefix(12))
        scheduleSavePrefs()
        showToast("已保存样式预设「\(preset.name)」")
    }

    func removeCustomPreset(id: String) {
        prefs.customPresets = (prefs.customPresets ?? []).filter { $0.id != id }
        scheduleSavePrefs()
    }

    // MARK: - Copy & Export

    func aiHandoffText() async throws -> String {
        let id = currentDoc.id
        guard !id.isEmpty, await saveNow(auto: true), currentDoc.id == id, let revision = currentDoc.revision else {
            throw NSError(domain: "WechatArticleEditor", code: 1, userInfo: [
                NSLocalizedDescriptionKey: lastSaveError ?? "请先打开并保存当前文稿"
            ])
        }
        let lookup = try backend.aiLaunchConfiguration(arguments: ["get", "--", id])
        let reference: [String: Any] = ["id": id, "revision": revision, "cli": lookup]
        let json = try JSONSerialization.data(withJSONObject: reference, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        return """
        请按我随附的要求编辑这篇本机公众号文稿。先用 MCP 的 article_get 读取，也可用下方 cli 提供的程序和参数读取。
        从 article_catalog（CLI 的 catalog）选择排版和组件。保存时使用所读版本的 revision，遇到版本冲突先重新读取并合并。用 article_render 检查本地排版。

        \(String(decoding: json, as: UTF8.self))
        """
    }

    static var codexApplication: URL? {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.openai.codex")
    }

    func codexComposerURL(instruction: String? = nil) async throws -> URL {
        let handoff = try await aiHandoffText()
        let suffix = instruction.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 } ?? ""
        var link = URLComponents()
        link.scheme = "codex"
        link.host = "new"
        link.queryItems = [URLQueryItem(name: "prompt", value: handoff + "\n\n我的修改要求：" + suffix)]
        // Codex reads application/x-www-form-urlencoded query parameters.
        link.percentEncodedQuery = link.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = link.url else { throw URLError(.badURL) }
        return url
    }

    func continueInCodex() async {
        guard let app = Self.codexApplication else {
            showToast("未找到 Codex，可从 AI 菜单复制当前文稿引用")
            return
        }
        do {
            let url = try await codexComposerURL()
            _ = try await NSWorkspace.shared.open([url], withApplicationAt: app, configuration: .init())
        } catch { showToast(error.localizedDescription) }
    }

    func runAICopilot(instruction: String) async {
        if let app = Self.codexApplication {
            do {
                let url = try await codexComposerURL(instruction: instruction)
                _ = try await NSWorkspace.shared.open([url], withApplicationAt: app, configuration: .init())
            } catch { showToast(error.localizedDescription) }
        } else {
            do {
                let text = try await aiHandoffText() + "\n\n我的修改要求：\(instruction)"
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text, forType: .string)
                showToast("已复制文稿引用与总编指令，直接粘贴给 AI 即可")
            } catch { showToast(error.localizedDescription) }
        }
    }

    func copyAIHandoff() async {
        do {
            let text = try await aiHandoffText()
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            showToast("文稿引用已复制，粘贴到本机 AI 客户端并写下修改要求")
        } catch { showToast(error.localizedDescription) }
    }

    func copyMCPConfiguration() {
        do {
            let server = try backend.aiLaunchConfiguration(arguments: ["mcp"])
            let json = try JSONSerialization.data(withJSONObject: ["mcpServers": ["wechat-article": server]], options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(String(decoding: json, as: UTF8.self), forType: .string)
            showToast("已复制此编辑器的 MCP 连接配置")
        } catch { showToast(error.localizedDescription) }
    }

    func copyTitle() {
        let t = currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else {
            showToast("请先填写文章标题")
            return
        }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(t, forType: .string)
        showToast("已复制文章标题")
    }

    func copyWechatRichHTML() async {
        guard !currentDoc.id.isEmpty else { return }
        guard await saveNow(auto: true) else {
            showToast(lastSaveError ?? "请先保存本机文稿")
            return
        }
        do {
            let res = try await backend.previewArticle(id: currentDoc.id)
            previewHTML = res.html
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setString(res.html, forType: .html)
            pb.setString(currentMarkdownForInspection(), forType: .string)
            showToast("已复制微信富文本，可直接粘贴到公众号后台")
        } catch {
            showToast("复制失败：\(error.localizedDescription)")
        }
    }

    func exportMarkdownFile() async {
        let articleID = currentDoc.id
        let mode = editorMode
        let md = mode == 0 ? await editor.flushPendingWebSync() : currentMarkdownForInspection()
        guard articleID == currentDoc.id, mode == editorMode else { return }
        let base = currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "article" : currentDoc.title
        onExportTextFile?("\(base).md", md)
    }

    func exportHTMLFile() async {
        guard !currentDoc.id.isEmpty else { return }
        guard await saveNow(auto: true) else {
            showToast(lastSaveError ?? "请先保存本机文稿")
            return
        }
        if let res = try? await backend.previewArticle(id: currentDoc.id) {
            let base = currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "article" : currentDoc.title
            onExportTextFile?("\(base).html", res.page ?? res.html)
        }
    }

    // MARK: - Images, Cover & Components

    func pickAndUploadImage(setAsCover: Bool = false, completion: ((String) -> Void)? = nil) {
        let panel = NSOpenPanel()
        panel.title = setAsCover ? "选择封面图片" : "选择要插入的图片"
        var types: [UTType] = [.png, .jpeg, .gif, .webP]
        if let heic = UTType("public.heic") { types.append(heic) }
        panel.allowedContentTypes = types
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        if panel.runModal() == .OK, let url = panel.url, let data = try? Data(contentsOf: url) {
            Task {
                if let name = await uploadAndInsertImage(data: data, filename: url.lastPathComponent, setAsCover: setAsCover) {
                    completion?(name)
                }
            }
        }
    }

    @discardableResult
    func uploadAndInsertImage(data: Data, filename: String, setAsCover: Bool, insertInDocument: Bool = true) async -> String? {
        guard let image = NSImage(data: data) else {
            showToast("无法解析图片文件")
            return nil
        }
        guard !currentDoc.id.isEmpty else {
            showToast("请先新建或打开一篇文章")
            return nil
        }
        let articleID = currentDoc.id
        // Convert non-PNG/JPEG/GIF (e.g. WebP/HEIC) to PNG so backend assetName accepts it cleanly
        var uploadData = data
        var uploadName = filename
        let ext = (filename as NSString).pathExtension.lowercased()
        let stem = (filename as NSString).deletingPathExtension
        if !["png", "jpg", "jpeg", "gif"].contains(ext),
           let tiff = image.tiffRepresentation,
           let rep = NSBitmapImageRep(data: tiff),
           let png = rep.representation(using: .png, properties: [:]) {
            uploadData = png
            uploadName = "\(stem).png"
        }
        // Avoid 409 duplicate filename conflict when uploading a new image with the same name
        let existingLower = Set((currentDoc.assets ?? []).map { $0.lowercased() })
        if existingLower.contains(uploadName.lowercased()) {
            let extPart = (uploadName as NSString).pathExtension
            let stemPart = (uploadName as NSString).deletingPathExtension
            uploadName = "\(stemPart)-\(Int(Date().timeIntervalSince1970)).\(extPart.isEmpty ? "png" : extPart)"
        }

        do {
            let updated: ArticleDocument
            do {
                updated = try await backend.uploadAsset(articleId: articleID, filename: uploadName, data: uploadData)
            } catch {
                // Retry once as normalized PNG with unique name if extension/format mismatched or collided
                if let tiff = image.tiffRepresentation,
                   let rep = NSBitmapImageRep(data: tiff),
                   let png = rep.representation(using: .png, properties: [:]) {
                    let fallbackName = "\(stem.isEmpty ? "image" : stem)-\(Int(Date().timeIntervalSince1970)).png"
                    updated = try await backend.uploadAsset(articleId: articleID, filename: fallbackName, data: png)
                    uploadName = fallbackName
                } else {
                    throw error
                }
            }
            guard currentDoc.id == articleID else { return nil }
            let prevSet = Set(currentDoc.assets ?? [])
            let normalizedName = uploadName.precomposedStringWithCanonicalMapping
            let newName = updated.assets?.first(where: { $0 == normalizedName })
                ?? updated.assets?.first(where: { !prevSet.contains($0) }) ?? normalizedName
            currentDoc.revision = updated.revision
            currentDoc.assets = updated.assets
            imageCache[newName] = image
            editor.updateWebAssets(articleId: currentDoc.id, assets: updated.assets ?? [])
            if !insertInDocument { return newName }
            if setAsCover {
                applyCover(name: newName, crop: CoverCrop(wide: 50, square: 50))
            } else if editorMode == 1 {
                sourceMarkdown += "\n\n![](<\(newName)>)\n"
                scheduleAutoSave()
            } else if editorMode == 2 {
                let trimmed = currentDoc.markdown.trimmingCharacters(in: .newlines)
                let nextMd = trimmed.isEmpty ? "![](<\(newName)>)" : trimmed + "\n\n![](<\(newName)>)"
                currentDoc.markdown = nextMd
                sourceMarkdown = nextMd
                await saveNow(auto: true)
                await refreshPreview()
            } else {
                editor.insertInlineImage(image: image, src: newName)
                await saveNow(auto: true)
            }
            showToast(setAsCover ? "已上传并设为封面：\(newName)" : "已上传并插入图片：\(newName)")
            return newName
        } catch {
            showToast("上传图片失败：\(error.localizedDescription)")
            return nil
        }
    }

    private func uploadImageRow(articleID: String, dropID: String, files: [(Data, String)]) async {
        if isSaving { _ = await saveNow(auto: true) }
        guard currentDoc.id == articleID, editorMode == 0, let bridge = editor.webBridge else { return }
        isUploadingImageRow = true
        var names: [String] = []
        for (data, filename) in files {
            guard currentDoc.id == articleID else { break }
            if let name = await uploadAndInsertImage(data: data, filename: filename, setAsCover: false, insertInDocument: false) {
                names.append(name)
            }
        }
        let inserted = await bridge.completeImageDrop(dropID, names: names)
        isUploadingImageRow = false
        if inserted || !saveWaiters.isEmpty { await saveNow(auto: true) }
        if currentDoc.id == articleID, !names.isEmpty {
            showToast(inserted ? "已并排插入 \(names.count) 张图片" : "图片已存入素材，原落点已不可用")
        }
    }

    func applyCover(name: String, crop: CoverCrop?) {
        currentDoc.cover = name.isEmpty ? nil : name
        currentDoc.coverCrop = name.isEmpty ? nil : crop
        scheduleAutoSave()
        showToast(name.isEmpty ? "已移除文章封面" : "已更新文章封面与裁剪取景")
    }

    func frameLocalAsset(name: String, style: String) async {
        guard !currentDoc.id.isEmpty else { return }
        let articleID = currentDoc.id
        showToast("正在生成大片包装图…")
        do {
            let result = try await backend.frameAsset(articleId: articleID, name: name, style: style)
            guard currentDoc.id == articleID else { return }
            currentDoc.revision = result.doc.revision
            currentDoc.assets = result.doc.assets
            if let img = await backend.loadAssetImage(articleId: articleID, name: result.assetName) {
                imageCache[result.assetName] = img
            }
            editor.updateWebAssets(articleId: articleID, assets: result.doc.assets ?? [])
            showToast("已生成「\(result.assetName)」，点击即可插入正文")
        } catch {
            showToast("包装失败：\(error.localizedDescription)")
        }
    }

    func isAssetReferencedInBody(_ name: String) -> Bool {
        let md = currentMarkdownForInspection()
        return md.contains("(\(name))") || md.contains("(<\(name)>)")
    }

    func deleteLocalAsset(_ name: String, skipConfirm: Bool = false) async {
        guard !currentDoc.id.isEmpty else { return }
        let articleID = currentDoc.id
        let usedInBody = isAssetReferencedInBody(name)
        let isCover = currentDoc.cover == name
        if !skipConfirm {
            let alert = NSAlert()
            alert.messageText = "确定删除素材「\(name)」吗？"
            if usedInBody || isCover {
                alert.informativeText = "这张图片当前正被\(isCover ? "封面" : "")\(isCover && usedInBody ? "和" : "")\(usedInBody ? "正文" : "")引用，删除后对应位置将无法显示图片。"
            } else {
                alert.informativeText = "该图片未在正文或封面中使用，删除后不可恢复。"
            }
            alert.addButton(withTitle: "删除")
            alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
        }
        guard await saveNow(auto: true) else { return }
        do {
            let updated = try await backend.deleteAsset(articleId: articleID, name: name)
            guard currentDoc.id == articleID else { return }
            currentDoc.revision = updated.revision
            currentDoc.assets = updated.assets
            currentDoc.cover = updated.cover
            currentDoc.coverCrop = updated.coverCrop
            imageCache.removeValue(forKey: name)
            editor.updateWebAssets(articleId: articleID, assets: updated.assets ?? [])
            showToast("已删除图片：\(name)")
        } catch {
            showToast("删除失败：\(error.localizedDescription)")
        }
    }

    func promptRenameLocalAsset(_ oldName: String) {
        let alert = NSAlert()
        alert.messageText = "重命名图片素材"
        alert.informativeText = "重命名后会自动同步更新正文与封面中的所有引用。"
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = oldName
        alert.accessoryView = field
        alert.addButton(withTitle: "重命名")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let nextName = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !nextName.isEmpty, nextName != oldName else { return }
        Task { await renameLocalAsset(oldName: oldName, newName: nextName) }
    }

    func renameLocalAsset(oldName: String, newName: String) async {
        guard !currentDoc.id.isEmpty else { return }
        let articleID = currentDoc.id
        guard await saveNow(auto: true) else { return }
        do {
            let updated = try await backend.renameAsset(articleId: articleID, oldName: oldName, newName: newName)
            guard currentDoc.id == articleID else { return }
            let finalName = updated.assets?.first(where: { !Set(currentDoc.assets ?? []).contains($0) }) ?? newName
            if let img = imageCache.removeValue(forKey: oldName) {
                imageCache[finalName] = img
            }
            isLoadingArticle = true
            currentDoc = updated
            sourceMarkdown = updated.markdown
            isLoadingArticle = false
            editor.loadMarkdown(
                updated.markdown,
                theme: activeTheme,
                articleId: updated.id,
                assets: updated.assets ?? [],
                webOptions: webRenderOptions,
                resetHistory: false
            ) { [weak self] src in self?.imageCache[src] }
            if editorMode == 2 { await refreshPreview() }
            showToast("已重命名为「\(finalName)」并同步正文引用")
        } catch {
            showToast("重命名失败：\(error.localizedDescription)")
        }
    }

    func cleanUnusedLocalAssets() async {
        let unused = (currentDoc.assets ?? []).filter { name in
            currentDoc.cover != name && !isAssetReferencedInBody(name)
        }
        guard !unused.isEmpty else {
            showToast("所有本机图片均已被引用")
            return
        }
        let alert = NSAlert()
        alert.messageText = "清理 \(unused.count) 张未引用图片？"
        alert.informativeText = "将删除未在正文和封面中使用的本机图片，删除后不可恢复。"
        alert.addButton(withTitle: "清理")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        for name in unused {
            await deleteLocalAsset(name, skipConfirm: true)
        }
        showToast("已清理 \(unused.count) 张未引用图片")
    }

    func insertExistingAsset(_ name: String) {
        if editorMode == 1 {
            sourceMarkdown += "\n\n![](<\(name)>)\n"
            scheduleAutoSave()
        } else if editorMode == 2 {
            let trimmed = currentDoc.markdown.trimmingCharacters(in: .newlines)
            let nextMd = trimmed.isEmpty ? "![](<\(name)>)" : trimmed + "\n\n![](<\(name)>)"
            currentDoc.markdown = nextMd
            sourceMarkdown = nextMd
            scheduleAutoSave()
            Task { await refreshPreview() }
        } else {
            let img = imageCache[name] ?? WechatMarkdownCodec.placeholderImage(label: name)
            editor.insertInlineImage(image: img, src: name)
        }
        showToast("已插入图片：\(name)")
    }

    func importAndInsertCloudImage(urlString: String, suggestedName: String) async {
        guard let url = URL(string: urlString) else { return }
        showToast("正在导入微信素材…")
        do {
            let (data, _) = try await URLSession.shared.data(from: url)
            let name = suggestedName.isEmpty ? "wechat-\(Int(Date().timeIntervalSince1970)).png" : suggestedName
            await uploadAndInsertImage(data: data, filename: name, setAsCover: false)
        } catch {
            showToast("导入微信素材失败：\(error.localizedDescription)")
        }
    }

    func insertAssetsAsGallery() {
        let assets = currentDoc.assets ?? []
        guard assets.count >= 2 else { return }
        let lines = assets.prefix(6).enumerated().map { idx, name in "![图 \(idx + 1)](<\(name)>)" }
        let md = ":::gallery\n" + lines.joined(separator: "\n") + "\n:::"
        insertMarkdownBlock(md)
        showToast("已将 \(min(6, assets.count)) 张图片插入为横滑图集")
    }

    func insertMarkdownBlock(_ md: String) {
        if editorMode == 1 {
            let trimmed = sourceMarkdown.trimmingCharacters(in: .newlines)
            sourceMarkdown = trimmed.isEmpty ? md : trimmed + "\n\n" + md + "\n"
            scheduleAutoSave()
        } else if editorMode == 2 {
            let trimmed = currentDoc.markdown.trimmingCharacters(in: .newlines)
            let nextMd = trimmed.isEmpty ? md : trimmed + "\n\n" + md
            currentDoc.markdown = nextMd
            sourceMarkdown = nextMd
            scheduleAutoSave()
            Task { await refreshPreview() }
        } else {
            editor.insertMarkdownSnippet(md) { [weak self] src in self?.imageCache[src] }
        }
    }

    func insertHyperlink(label: String, url: String) {
        if editorMode == 1 {
            sourceMarkdown += "[\(label)](\(url))"
            scheduleAutoSave()
        } else if editorMode == 2 {
            let trimmed = currentDoc.markdown.trimmingCharacters(in: .newlines)
            let nextMd = trimmed.isEmpty ? "[\(label)](\(url))" : trimmed + "\n\n[\(label)](\(url))"
            currentDoc.markdown = nextMd
            sourceMarkdown = nextMd
            scheduleAutoSave()
            Task { await refreshPreview() }
        } else {
            editor.insertStyledLink(label: label, url: url)
        }
    }

    func openFindInterface() {
        if editorMode != 0 {
            Task {
                await switchEditorMode(to: 0)
                if editorMode == 0 { editor.openFindBar() }
            }
        } else {
            editor.openFindBar()
        }
    }

    func openComponentLibrary() {
        showLeftSidebar = true
        leftTab = 2
        templateTab = 1
    }

    func insertCatalogEffect(_ eff: CatalogEffect) {
        var snippet = eff.example
        if (eff.form ?? eff.id) == "gallery" {
            let assets = currentDoc.assets ?? []
            if assets.isEmpty {
                leftTab = 3
                showToast("请先在「图片」栏上传配图，再插入这个图片样式")
                return
            }
            let count = max(1, eff.imageCount ?? 2)
            let imgs = assets.prefix(count).enumerated().map { idx, name in
                let cap = eff.id == "phototitle" ? "图片标题" : eff.id == "qrnote" ? "长按识别二维码" : "图 \(idx + 1)"
                return "![\(cap)](<\(name)>)"
            }
            snippet = ":::\(eff.id)\n" + imgs.joined(separator: "\n") + "\n:::"
        }
        var recents = (prefs.recentEffects ?? []).filter { $0 != eff.id }
        recents.insert(eff.id, at: 0)
        prefs.recentEffects = Array(recents.prefix(24))
        scheduleSavePrefs()
        insertMarkdownBlock(snippet)
        showToast("已插入组件「\(eff.name)」")
    }

    func toggleFavoriteEffect(_ id: String) {
        var favs = prefs.favoriteEffects ?? []
        if let idx = favs.firstIndex(of: id) {
            favs.remove(at: idx)
        } else {
            favs.insert(id, at: 0)
        }
        prefs.favoriteEffects = favs
        scheduleSavePrefs()
    }

    // MARK: - Preflight Fixes

    func applyExternalLinksToFootnotes() {
        let md = currentMarkdownForInspection()
        let res = PreflightEngine.convertExternalLinksToFootnotes(md)
        guard res.count > 0 else {
            showToast("未检测到需要转换的非公众号外链")
            return
        }
        replaceEntireMarkdown(res.markdown)
        showToast("已将 \(res.count) 处外链转为文末参考脚注")
    }

    func applyTypographyNormalize() {
        let md = currentMarkdownForInspection()
        let next = PreflightEngine.normalizeTypography(md)
        guard next != md else {
            showToast("当前正文格式已很规范")
            return
        }
        replaceEntireMarkdown(next)
        showToast("已完成中英文空格与空行规范化")
    }

    private func replaceEntireMarkdown(_ next: String) {
        currentDoc.markdown = next
        sourceMarkdown = next
        editor.loadMarkdown(
            next,
            theme: activeTheme,
            articleId: currentDoc.id,
            assets: currentDoc.assets ?? [],
            webOptions: webRenderOptions
        ) { [weak self] src in self?.imageCache[src] }
        scheduleAutoSave()
    }

    // MARK: - Snippets, Footer Template & Snapshots (Persisted in /api/prefs)

    func addSavedSnippet(title: String, body: String) {
        var list = prefs.savedSnippets ?? []
        list.insert(SavedSnippet(id: "sn-\(Int(Date().timeIntervalSince1970 * 1000))", title: title, body: body), at: 0)
        prefs.savedSnippets = Array(list.prefix(30))
        scheduleSavePrefs()
        showToast("已收藏片段「\(title)」")
    }

    func deleteSavedSnippet(id: String) {
        prefs.savedSnippets = (prefs.savedSnippets ?? []).filter { $0.id != id }
        scheduleSavePrefs()
    }

    func updateFooterTemplate(_ text: String) {
        prefs.footerTemplate = text
        scheduleSavePrefs()
    }

    func appendFooterTemplate() {
        let tpl = (prefs.footerTemplate ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !tpl.isEmpty else {
            showToast("请先输入固定尾注模板内容")
            return
        }
        let cur = currentMarkdownForInspection().trimmingCharacters(in: .newlines)
        let combined = (cur.isEmpty ? "" : cur + "\n\n---\n\n") + tpl + "\n"
        replaceEntireMarkdown(combined)
        showToast("已将固定尾注模板追加到文末")
    }

    var activeLayoutPreset: WechatLayoutPreset {
        WechatLayoutPreset(rawValue: currentDoc.layout ?? "standard") ?? .standard
    }

    func saveAutoSnapshotIfNeeded(minIntervalMs: Double = 180_000) {
        let key = currentDoc.id.isEmpty ? "draft" : currentDoc.id
        let md = currentMarkdownForInspection()
        let title = currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "未命名文章" : currentDoc.title
        let list = prefs.snapshots?[key] ?? []
        let nowMs = Date().timeIntervalSince1970 * 1000
        if let latest = list.first {
            if latest.markdown == md && latest.title == title { return }
            let elapsed = nowMs - latest.at
            let wordDelta = abs(editor.wordCount - latest.words)
            if elapsed < minIntervalMs && wordDelta < 40 { return }
        }
        saveSnapshot(silent: true)
    }

    func saveSnapshot(silent: Bool) {
        let key = currentDoc.id.isEmpty ? "draft" : currentDoc.id
        let md = currentMarkdownForInspection()
        let title = currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "未命名文章" : currentDoc.title
        var all = prefs.snapshots ?? [:]
        var list = all[key] ?? []
        if let latest = list.first, latest.markdown == md && latest.title == title {
            if !silent { showToast("当前内容与最新历史版本一致") }
            return
        }
        let snap = DocSnapshot(at: Date().timeIntervalSince1970 * 1000, title: title, markdown: md, words: editor.wordCount)
        list.insert(snap, at: 0)
        all[key] = Array(list.prefix(40))
        prefs.snapshots = all
        scheduleSavePrefs()
        if !silent { showToast("已保存本地历史版本") }
    }

    func restoreSnapshot(_ snap: DocSnapshot) {
        let alert = NSAlert()
        alert.messageText = "恢复历史版本？"
        alert.informativeText = "将恢复「\(snap.title)」（\(snap.words) 字）。系统会先自动备份当前内容，随时可再次切回。"
        alert.addButton(withTitle: "恢复")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        restoreSnapshotDirect(snap)
    }

    func restoreSnapshotDirect(_ snap: DocSnapshot) {
        // Backup current state first so recovery is always reversible
        saveSnapshot(silent: true)
        currentDoc.title = snap.title
        replaceEntireMarkdown(snap.markdown)
        showToast("已恢复历史版本（当前修改已自动留存备份）")
    }

    func saveSnapshotAsNewArticle(_ snap: DocSnapshot) async {
        let copy = ArticleDocument(
            id: "",
            title: (snap.title.isEmpty ? "未命名文章" : snap.title) + "（历史副本）",
            author: currentDoc.author,
            digest: currentDoc.digest,
            markdown: snap.markdown,
            template: currentDoc.template,
            font: currentDoc.font,
            layout: currentDoc.layout,
            lineHeight: currentDoc.lineHeight,
            paragraphGap: currentDoc.paragraphGap,
            letterSpacing: currentDoc.letterSpacing,
            accentColor: currentDoc.accentColor,
            firstIndent: currentDoc.firstIndent,
            sidePadding: currentDoc.sidePadding,
            outputMode: currentDoc.outputMode,
            sourceUrl: currentDoc.sourceUrl,
            comments: currentDoc.comments
        )
        do {
            let created = try await backend.saveArticle(copy)
            articles = (try? await backend.listArticles()) ?? articles
            await openArticle(id: created.id)
            showToast("已另存为新稿：\(created.title)")
        } catch {
            showToast("另存历史副本失败：\(error.localizedDescription)")
        }
    }

    func revealArticlesFolderInFinder(articleID: String? = nil) {
        if let articleID, articleID != currentDoc.id {
            Task {
                do {
                    revealInFinder(try await backend.loadArticle(id: articleID))
                } catch {
                    showToast("无法定位文稿：\(error.localizedDescription)")
                }
            }
        } else {
            revealInFinder(articleID == nil ? nil : currentDoc)
        }
    }

    private func revealInFinder(_ article: ArticleDocument?) {
        if let source = article?.source {
            let file = URL(fileURLWithPath: source.path)
            guard FileManager.default.fileExists(atPath: file.path) else {
                showToast("找不到原 Markdown：\(file.lastPathComponent)")
                return
            }
            NSWorkspace.shared.activateFileViewerSelecting([file])
            return
        }
        guard let root = backend.workspaceRoot else {
            showToast("文稿库尚未就绪")
            return
        }
        let folder = article.map {
            root.appendingPathComponent($0.id, isDirectory: true)
                .appendingPathComponent("公众号编辑器", isDirectory: true)
        } ?? root
        if !NSWorkspace.shared.open(folder) {
            showToast("无法打开文件夹：\(folder.lastPathComponent)")
        }
    }

    private func persistLastArticleId(_ id: String) {
        guard prefs.lastArticleId != id else { return }
        prefs.lastArticleId = id
        scheduleSavePrefs()
    }

    private func scheduleSavePrefs() {
        prefsSaveTask?.cancel()
        let snapshot = prefs
        prefsSaveTask = Task {
            try? await Task.sleep(nanoseconds: 400_000_000)
            guard !Task.isCancelled else { return }
            await backend.savePrefs(snapshot)
        }
    }

    // MARK: - Account & WeChat Publish / Cloud Lists

    func refreshAccount(forceProfile: Bool) async {
        do {
            account = forceProfile ? try await backend.refreshAccountProfile() : try await backend.getAccount()
            if forceProfile { showToast("公众号资料已刷新") }
        } catch {
            if forceProfile { showToast("刷新失败：\(error.localizedDescription)") }
        }
    }

    func queryRemoteStatus() async {
        guard !currentDoc.id.isEmpty else { return }
        do {
            remoteStatus = try await backend.queryStatus(id: currentDoc.id)
        } catch {
            remoteStatus = WechatActionResult(state: "unknown", message: error.localizedDescription, revision: nil, mediaId: nil, canRetryNonPublic: nil, recovery: nil)
        }
    }

    func syncToWechatDraft(retryNonPublic: Bool = false) async {
        guard !currentDoc.id.isEmpty else { return }
        guard !(currentDoc.cover ?? "").isEmpty else {
            showToast("请先在「发行台」左侧或顶部「···」菜单中选择封面图后再同步")
            return
        }
        isSyncingDraft = true
        defer { isSyncingDraft = false }
        guard await saveNow(auto: true) else {
            showToast(lastSaveError ?? "请先保存本机文稿")
            return
        }
        do {
            let res = try await backend.syncDraft(id: currentDoc.id, revision: currentDoc.revision, retryNonPublic: retryNonPublic)
            remoteStatus = res
            showToast(res.message ?? "已同步到微信公众号草稿箱")
        } catch {
            remoteStatus = WechatActionResult(state: "failed", message: "同步失败：\(error.localizedDescription)", revision: currentDoc.revision, mediaId: nil, canRetryNonPublic: nil, recovery: nil)
            showToast("同步失败：\(error.localizedDescription)")
        }
    }

    func sendMobilePreview(towxname: String) async {
        let cleaned = towxname.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, !currentDoc.id.isEmpty else { return }
        prefs.previewWxname = cleaned
        scheduleSavePrefs()
        guard !(currentDoc.cover ?? "").isEmpty else {
            showToast("请先选择封面图片再发送微信预览")
            return
        }
        isSyncingDraft = true
        defer { isSyncingDraft = false }
        guard await saveNow(auto: true) else {
            showToast(lastSaveError ?? "请先保存本机文稿")
            return
        }
        do {
            let res = try await backend.sendMobilePreview(id: currentDoc.id, revision: currentDoc.revision, towxname: cleaned)
            remoteStatus = res
            showToast(res.message ?? "已发送手机微信预览至 \(cleaned)")
        } catch {
            showToast("发送预览失败：\(error.localizedDescription)")
        }
    }

    func loadCloudDrafts(append: Bool) async {
        cloudDraftsError = nil
        let offset = append ? (cloudDraftNextOffset ?? 0) : 0
        do {
            let res = try await backend.listWechatDrafts(offset: offset)
            cloudDraftTotal = res.total ?? res.items.count
            cloudDraftNextOffset = res.nextOffset
            if append { cloudDrafts.append(contentsOf: res.items) } else { cloudDrafts = res.items }
        } catch {
            cloudDraftsError = error.localizedDescription
        }
    }

    func deleteCloudDraft(mediaId: String) async {
        let alert = NSAlert()
        alert.messageText = "确定从微信草稿箱删除这份草稿吗？"
        alert.informativeText = "删除后无法恢复。"
        alert.addButton(withTitle: "删除")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do {
            try await backend.deleteWechatDraft(mediaId: mediaId)
            showToast("已从微信草稿箱删除")
            await loadCloudDrafts(append: false)
        } catch {
            showToast("删除失败：\(error.localizedDescription)")
        }
    }

    func loadCloudPublished(append: Bool) async {
        cloudPublishedError = nil
        let offset = append ? (cloudPublishedNextOffset ?? 0) : 0
        do {
            let res = try await backend.listWechatPublished(offset: offset)
            cloudPublishedTotal = res.total ?? 0
            cloudPublishedNextOffset = res.nextOffset
            let flat = res.items.flatMap(\.articles)
            if append { cloudPublished.append(contentsOf: flat) } else { cloudPublished = flat }
        } catch {
            cloudPublishedError = error.localizedDescription
        }
    }

    func loadCloudMaterials(append: Bool) async {
        cloudMaterialsError = nil
        let offset = append ? (cloudMaterialNextOffset ?? 0) : 0
        do {
            let res = try await backend.listWechatMaterials(offset: offset, type: "image")
            cloudMaterialNextOffset = res.nextOffset
            if append { cloudMaterials.append(contentsOf: res.items) } else { cloudMaterials = res.items }
        } catch {
            cloudMaterialsError = error.localizedDescription
        }
    }

    func loadCloudVideos(append: Bool) async {
        cloudVideosError = nil
        let offset = append ? (cloudVideoNextOffset ?? 0) : 0
        do {
            let res = try await backend.listWechatMaterials(offset: offset, type: "video")
            cloudVideoTotal = res.total ?? res.items.count
            cloudVideoNextOffset = res.nextOffset
            if append { cloudVideos.append(contentsOf: res.items) } else { cloudVideos = res.items }
        } catch {
            cloudVideosError = error.localizedDescription
        }
    }

    func insertWechatVideoBlock(_ item: WechatMaterialItem) {
        let name = (item.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let title = name.isEmpty ? "公众号视频素材" : name
        let idLabel = (item.vid?.isEmpty == false ? "VID：\(item.vid!)" : (item.mediaId?.isEmpty == false ? "Media ID：\(item.mediaId!)" : ""))
        guard !idLabel.isEmpty else { showToast("此视频缺少素材 ID，请刷新素材库"); return }
        let detail = idLabel
        let block = ":::notice\n🎬 微信视频素材：\(title)\n---\n\(detail)\n:::"
        insertMarkdownBlock(block)
        showToast("已插入微信视频：\(title)")
    }

    func refreshPreview() async {
        previewRequest += 1
        let request = previewRequest
        let id = currentDoc.id
        previewError = nil
        guard !id.isEmpty else { return }
        if hasUnsavedChanges || editor.isDirty || isSaving {
            guard await saveNow(auto: true) else {
                if request == previewRequest { previewError = lastSaveError ?? "文稿保存失败" }
                return
            }
        }
        do {
            let response = try await backend.previewArticle(id: id)
            if request == previewRequest && currentDoc.id == id { previewHTML = response.html }
        } catch {
            if request == previewRequest && currentDoc.id == id { previewError = error.localizedDescription }
        }
    }

    func refreshPreviewIfVisible() {
        if editorMode == 0 {
            editor.restyleDocument(theme: activeTheme, webOptions: webRenderOptions) { [weak self] src in self?.imageCache[src] }
        } else if editorMode == 2 {
            Task { await refreshPreview() }
        }
    }

    func zoomIn() { zoom = min(1.5, ((zoom * 100).rounded() + 10) / 100) }
    func zoomOut() { zoom = max(0.8, ((zoom * 100).rounded() - 10) / 100) }
    func zoomReset() { zoom = 1.0 }
}

struct NativeEditorView: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.colorScheme) private var systemColorScheme
    @State private var showWordCountPopover: Bool = false

    var body: some View {
        VStack(spacing: 0) {
            GeometryReader { geometry in
                topToolbar(compact: geometry.size.width < 1160)
            }
            .frame(height: 52)
            Divider().opacity(0.6)
            HSplitView {
                if model.showLeftSidebar {
                    NativeLeftSidebar(model: model)
                        .frame(minWidth: 230, idealWidth: 264, maxWidth: 350)
                }
                centerCanvas
                    .frame(minWidth: 440, maxWidth: .infinity, maxHeight: .infinity)
                if model.showRightInspector {
                    NativeRightInspector(model: model, editor: model.editor)
                        .frame(minWidth: 264, idealWidth: 288, maxWidth: 340)
                }
            }
        }
        .task(id: model.currentDoc.source?.path) {
            guard model.currentDoc.source != nil else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(2)) }
                catch { return }
                await model.refreshExternalChanges()
            }
        }
        .sheet(isPresented: $model.showCoverSheet) {
            CoverCropSheet(model: model)
        }
        .sheet(isPresented: $model.showPublishSheet) {
            PublishSheet(model: model)
        }
        .sheet(isPresented: $model.showPreflightSheet) {
            PreflightSheet(model: model)
        }
        .sheet(isPresented: $model.showHyperlinkSheet) {
            HyperlinkSheet(model: model)
        }
        .sheet(isPresented: $model.showWechatToolsSheet) {
            WechatToolsSheet()
        }
        .sheet(isPresented: $model.showHistorySheet) {
            HistoryTimelineSheet(model: model)
        }
        .sheet(isPresented: $model.showAISheet) {
            AICopilotSheet(model: model)
        }
        .sheet(isPresented: $model.showBlueprintSheet) {
            StarterBlueprintSheet(model: model)
        }
    }

    private func topToolbar(compact: Bool) -> some View {
        ZStack {
            ToolbarWindowDragArea()

            HStack(spacing: compact ? 6 : 12) {
                // Align cleanly right after the vertically-centered macOS traffic lights
                Spacer().frame(width: 72)

                PagesToolbarCapsule {
                    PagesToolbarIconButton(icon: "sidebar.left", active: model.showLeftSidebar, helpText: "显示或隐藏文稿库") {
                        model.focusMode = false
                        model.showLeftSidebar.toggle()
                    }
                    Menu {
                        Button("新建空白文稿 (⌘N)", systemImage: "doc.badge.plus") {
                            Task { await model.createNewArticle() }
                        }
                        Button("从骨架起稿…", systemImage: "rectangle.3.group") {
                            model.showBlueprintSheet = true
                        }
                    } label: {
                        Image(systemName: "square.and.pencil")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Color.primary.opacity(0.72))
                            .frame(width: 28, height: 26)
                            .contentShape(Rectangle())
                    }
                    .menuStyle(.button)
                    .menuIndicator(.hidden)
                    .buttonStyle(.pagesHit)
                    .fixedSize()
                    .help("新建空白文稿或从文章骨架起稿")
                }

                // Quiet manuscript title + live status dot
                VStack(alignment: .leading, spacing: 1.5) {
                    Text(model.currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "未命名文章" : model.currentDoc.title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    if model.saveStatus == "保存失败" {
                        Button {
                            Task { await model.saveNow(auto: false) }
                        } label: {
                            HStack(spacing: 4) {
                                Circle().fill(Color.red).frame(width: 5.5, height: 5.5)
                                Text("保存失败 · 点击重试")
                                    .font(.system(size: 10, weight: .medium))
                            }
                            .foregroundStyle(.red)
                            .lineLimit(1)
                        }
                        .buttonStyle(.pagesHit)
                        .help(model.lastSaveError ?? "保存失败，点击重试")
                    } else {
                        HStack(spacing: 4.5) {
                            Circle()
                                .fill(model.hasUnsavedChanges ? Color.orange.opacity(0.85) : PagesTheme.amber.opacity(0.85))
                                .frame(width: 5, height: 5)
                            Text(model.saveStatus)
                                .font(.system(size: 10))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }
                .frame(maxWidth: compact ? 150 : 210, alignment: .leading)

                Spacer(minLength: 0)

                // Center: Pure 3-stage flow switcher (Write / Source / Mobile Preview)
                PagesPillTabs(
                    items: [(0, "写作"), (1, "源码"), (2, "预览")],
                    selection: Binding(
                        get: { model.editorMode },
                        set: { next in Task { await model.switchEditorMode(to: next) } }
                    ),
                    compact: true
                )
                .frame(width: 156, height: 30)

                Spacer(minLength: 0)

                // Right: Whisper-quiet utilities + single prominent Obsidian Ink CTA
                HStack(spacing: 8) {
                    PagesToolbarCapsule {
                        PagesToolbarIconButton(icon: "photo.badge.plus", helpText: "插入图片") {
                            model.pickAndUploadImage()
                        }
                        PagesToolbarIconButton(icon: "magnifyingglass", helpText: "查找与替换 (⌘F)") {
                            model.openFindInterface()
                        }
                        Menu {
                            Button("设置封面与裁切…", systemImage: "photo") { model.showCoverSheet = true }
                            Button("出版前检视（体检）…", systemImage: "checklist") { model.showPreflightSheet = true }
                            Button("历史版本与对比…", systemImage: "clock.arrow.circlepath") { model.showHistorySheet = true }
                            Divider()
                            Button("插入超链接 (⌘K)", systemImage: "link") { model.showHyperlinkSheet = true }
                            Menu("画布缩放 (\(Int(round(model.zoom * 100)))%)") {
                                ForEach([0.9, 1.0, 1.1, 1.25, 1.5], id: \.self) { z in
                                    Button("\(Int(round(z * 100)))%") { model.zoom = CGFloat(z) }
                                }
                            }
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(Color.primary.opacity(0.72))
                                .frame(width: 28, height: 26)
                                .contentShape(Rectangle())
                        }
                        .menuStyle(.button)
                        .menuIndicator(.hidden)
                        .buttonStyle(.pagesHit)
                        .fixedSize()
                        .help("封面、检视、历史与缩放")
                    }

                    PagesToolbarCapsule {
                        PagesToolbarIconButton(
                            icon: model.focusMode ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
                            active: model.focusMode,
                            helpText: "专注模式 (⌘\\)"
                        ) {
                            model.toggleFocusMode()
                        }
                        PagesToolbarIconButton(icon: "sidebar.right", active: model.showRightInspector, helpText: "排版与文稿面板") {
                            model.focusMode = false
                            model.showRightInspector.toggle()
                        }
                    }

                    Button("发行台", systemImage: "paperplane") {
                        model.showPublishSheet = true
                    }
                    .editorActionStyle(prominent: true)
                    .fixedSize(horizontal: true, vertical: false)
                    .help("预览封面、检视并同步到公众号草稿箱 (⌘⇧P)")
                }
            }
            .padding(.horizontal, 14)
        }
        .frame(height: 50)
        .background(PagesTheme.sidebarSurface)
    }

    private var centerCanvas: some View {
        VStack(spacing: 0) {
            canvasSurface
            Divider().opacity(0.45)
            canvasStatusBar
        }
    }

    private var canvasSurface: some View {
        ZStack(alignment: .top) {
            PagesTheme.canvasBackdrop
                .ignoresSafeArea()

            VStack(spacing: 0) {
                if model.hasExternalConflict {
                    HStack(spacing: 10) {
                        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(PagesTheme.amberText)
                        Text("这篇文稿已在外部更新，当前保留了你的修改")
                            .font(.caption.weight(.medium))
                        Spacer()
                        Button("另存为新稿") { Task { await model.saveConflictAsCopy() } }
                            .editorActionStyle()
                            .pagesCursor(.pointingHand)
                        Button("载入最新版") { Task { await model.reloadFromDiskAfterConflict() } }
                            .editorActionStyle(prominent: true)
                            .pagesCursor(.pointingHand)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(PagesTheme.amberSoft)
                }
                VStack(alignment: .leading, spacing: 10) {
                    if model.editorMode == 0 && model.mobileViewport {
                        HStack(spacing: 6) {
                            Image(systemName: "iphone")
                                .font(.system(size: 9.5, weight: .semibold))
                            Text("微信手机阅读列宽 · 414px")
                                .font(.system(size: 10, weight: .medium))
                            Spacer()
                            Text("建议单段 ≤ 4 行")
                                .font(.system(size: 10))
                        }
                        .foregroundStyle(PagesTheme.amberText.opacity(0.85))
                        .padding(.bottom, 4)
                    }
                    TextField("输入文章标题", text: Binding(
                        get: { model.currentDoc.title },
                        set: {
                            guard $0 != model.currentDoc.title else { return }
                            model.currentDoc.title = $0
                            model.scheduleAutoSave()
                        }
                    ), axis: .vertical)
                        .textFieldStyle(.plain)
                        .lineLimit(1...3)
                        .font(.system(size: model.mobileViewport ? 22 : 28, weight: .bold))
                        .foregroundStyle(model.editorMode == 0 ? Color(red: 0.11, green: 0.10, blue: 0.09) : Color.primary)
                    HStack(spacing: 10) {
                        TextField("作者署名", text: Binding(
                            get: { model.currentDoc.author ?? "" },
                            set: {
                                guard $0 != (model.currentDoc.author ?? "") else { return }
                                model.currentDoc.author = $0
                                model.scheduleAutoSave()
                            }
                        ))
                        .textFieldStyle(.plain)
                        .font(.system(size: 12.5))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: 160)
                        Spacer()
                        if model.editorMode == 0 {
                            Button {
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.85)) {
                                    model.mobileViewport.toggle()
                                }
                            } label: {
                                Label(model.mobileViewport ? "手机列宽" : "桌面画布", systemImage: model.mobileViewport ? "iphone" : "macwindow")
                            }
                            .editorActionStyle(model.mobileViewport ? .accent : .secondary)
                            .controlSize(.small)
                            .help("在宽幅写作画布与真实手机 414px 阅读列宽之间切换")
                        }

                        Button {
                            model.showRightInspector = true
                            model.rightTab = 1
                        } label: {
                            Image(systemName: "slider.horizontal.3")
                                .editorControlSurface(.subtle, compact: true, iconOnly: true)
                        }
                        .buttonStyle(.pagesHit)
                        .accessibilityLabel("文稿设置")
                        .help("文稿设置与摘要")
                    }
                    Rectangle()
                        .fill(PagesTheme.hairline)
                        .frame(height: 0.75)
                        .padding(.top, 2)
                }
                .padding(.leading, model.editorMode == 0 ? (model.mobileViewport ? 44 : 64) : 44)
                .padding(.trailing, model.mobileViewport ? 22 : 36)
                .padding(.top, 28)
                .padding(.bottom, 8)

                ZStack {
                    if model.backend.baseURL != nil {
                        WebCanvasRepresentable(controller: model.editor, backend: model.backend, zoom: model.zoom,
                                               isEditingEnabled: model.editorMode == 0)
                            .accessibilityHidden(model.editorMode != 0)
                    }
                    if model.editorMode == 1 || model.backend.baseURL == nil {
                        TextEditor(text: Binding(
                            get: { model.sourceMarkdown },
                            set: {
                                guard $0 != model.sourceMarkdown else { return }
                                model.sourceMarkdown = $0
                                model.scheduleAutoSave()
                            }
                        ))
                        .font(.system(size: 14, design: .monospaced))
                        .padding(.horizontal, 40)
                        .padding(.vertical, 12)
                    }
                }
            }
            .frame(maxWidth: model.mobileViewport ? 430 : 720, maxHeight: .infinity)
            .background(model.editorMode == 0 ? PagesTheme.paperLight : Color(nsColor: .textBackgroundColor))
            .environment(\.colorScheme, model.editorMode == 0 ? .light : systemColorScheme)
            .clipShape(RoundedRectangle(cornerRadius: model.mobileViewport ? 22 : 12))
            .overlay(RoundedRectangle(cornerRadius: model.mobileViewport ? 22 : 12).stroke(PagesTheme.hairline, lineWidth: 0.75))
            .shadow(color: .black.opacity(0.065), radius: 24, y: 8)
            .padding(.top, 18)
            .padding(.bottom, 12)
            .padding(.horizontal, 20)
            .opacity(model.editorMode == 2 ? 0 : 1)
            .allowsHitTesting(model.editorMode != 2)
            .accessibilityHidden(model.editorMode == 2)

            if model.editorMode == 2 {
                if let error = model.previewError {
                    ContentUnavailableView {
                        Label("手机预览生成失败", systemImage: "doc.text.magnifyingglass")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("重新预览") { Task { await model.refreshPreview() } }.editorActionStyle()
                    }
                } else if model.previewHTML.isEmpty {
                    ProgressView("正在生成手机预览…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    WechatPreviewWebView(html: model.previewHTML)
                }
            }

            if model.editorMode == 0 && model.editor.formatPainterActive {
                HStack(spacing: 8) {
                    Image(systemName: "paintbrush.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(PagesTheme.amberText)
                    Text(model.editor.formatPainterLocked ? "格式刷连刷锁定中：划选文字连续应用" : "格式刷已就绪：划选目标文字应用")
                        .font(.caption.weight(.medium))
                    Button("退出") {
                        model.editor.cancelInteractiveModes()
                    }
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(PagesTheme.amberText)
                    .buttonStyle(.pagesHit)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(Capsule().fill(.regularMaterial))
                .overlay(Capsule().stroke(PagesTheme.amber.opacity(0.45), lineWidth: 0.75))
                .shadow(color: .black.opacity(0.1), radius: 8, y: 3)
                .pagesCursor(.arrow)
                .padding(.top, 12)
            }

            if let toast = model.toastMessage {
                Text(toast)
                    .font(.caption.weight(.medium))
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(.regularMaterial)
                    .clipShape(Capsule())
                    .shadow(color: .black.opacity(0.12), radius: 8, y: 3)
                    .padding(.top, model.editor.formatPainterActive ? 48 : 14)
                    .transition(.opacity)
            }

        }
    }

    private var canvasStatusBar: some View {
        let mins = max(1, Int(ceil(Double(model.editor.wordCount) / 400.0)))
        return HStack(spacing: 10) {
            Button {
                showWordCountPopover.toggle()
            } label: {
                Text("\(model.editor.wordCount) 字 · 约 \(mins) 分钟阅读")
                    .font(.system(size: 11, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.pagesHit)
            .accessibilityLabel("文稿统计")
            .popover(isPresented: $showWordCountPopover, arrowEdge: .bottom) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("文稿统计")
                        .font(.system(size: 12, weight: .semibold))
                    Divider()
                    HStack {
                        Text("中英文字数").foregroundStyle(.secondary)
                        Spacer()
                        Text("\(model.editor.wordCount) 字").monospacedDigit().fontWeight(.medium)
                    }
                    HStack {
                        Text("章节标题数").foregroundStyle(.secondary)
                        Spacer()
                        Text("\(model.editor.headings.count) 个").monospacedDigit().fontWeight(.medium)
                    }
                    HStack {
                        Text("预计阅读").foregroundStyle(.secondary)
                        Spacer()
                        Text("约 \(mins) 分钟").monospacedDigit().fontWeight(.medium)
                    }
                }
                .font(.system(size: 12))
                .padding(12)
                .frame(width: 196)
            }

            Spacer(minLength: 4)

            Button {
                model.showAISheet = true
            } label: {
                Label("AI 副总编 · ⌘J", systemImage: "sparkles")
            }
            .editorActionStyle()
            .controlSize(.small)
            .accessibilityLabel("唤起 AI 副总编")
            .help("唤起 AI 副总编（⌘J）：标题打磨、手机节奏精修、衍生贴图版与口播稿")

            Menu {
                Button("复制微信富文本正文", systemImage: "doc.on.doc") { Task { await model.copyWechatRichHTML() } }
                Button("仅复制文章标题", systemImage: "textformat") { model.copyTitle() }
                Divider()
                Button("导出 Markdown 文件…", systemImage: "square.and.arrow.down") { Task { await model.exportMarkdownFile() } }
                Button("导出独立 HTML…", systemImage: "chevron.left.forwardslash.chevron.right") { Task { await model.exportHTMLFile() } }
            } label: {
                Label("复制 / 导出", systemImage: "doc.on.doc")
                    .editorControlSurface(.secondary, compact: true)
            }
            .menuStyle(.button)
            .menuIndicator(.hidden)
            .buttonStyle(.pagesHit)
            .fixedSize()
            .help("复制微信富文本、标题或导出文件")
        }
        .lineLimit(1)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .background(PagesTheme.sidebarSurface)
    }
}
