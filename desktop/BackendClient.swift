import AppKit
import Foundation

struct CoverCrop: Codable, Equatable {
    var wide: Double
    var square: Double
}

struct ArticleSummary: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let updatedAt: String?
    var revision: String? = nil

    var displayTitle: String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "未命名文章" : trimmed
    }
}

struct MarkdownSource: Codable {
    let path: String
}

struct ArticleDocument: Codable {
    var id: String
    var revision: String?
    var title: String
    var author: String?
    var digest: String?
    var markdown: String
    var template: String?
    var htmlStyle: [String:String]?
    var font: String?
    var layout: String?
    var lineHeight: String?
    var paragraphGap: String?
    var letterSpacing: String?
    var accentColor: String?
    var firstIndent: String?
    var sidePadding: String?
    var outputMode: String?
    var cover: String?
    var coverCrop: CoverCrop?
    var sourceUrl: String?
    var comments: String?
    var assets: [String]?
    var source: MarkdownSource?
    var sourceUnavailable: Bool?
}

struct PreviewResponse: Codable {
    let html: String
    let page: String?
}

struct WechatActionResult: Codable {
    let state: String?
    let message: String?
    let revision: String?
    let mediaId: String?
    let canRetryNonPublic: Bool?
    let recovery: String?
}

struct CatalogItem: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let description: String?
}

struct CatalogEffect: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let description: String?
    let category: String?
    let form: String?
    let imageCount: Int?
    let example: String
}

struct ArticleTemplate: Codable, Identifiable {
    let id: String
    let name: String
    let description: String
    let theme: String
    let font: String
    let layout: String
    let markdown: String
}

struct CatalogResponse: Codable {
    let articleTemplates: [ArticleTemplate]
    let templates: [CatalogItem]
    let fonts: [CatalogItem]
    let layouts: [CatalogItem]
    let effects: [CatalogEffect]
}

struct WechatAccountProfile: Codable {
    let name: String?
    let avatarDataUrl: String?
}

struct AccountInfo: Codable {
    let configured: Bool
    let appIdHint: String?
    let profile: WechatAccountProfile?
}

struct WechatDraftArticle: Codable, Identifiable {
    var id: String { (title ?? "") + (digest ?? "") }
    let title: String?
    let digest: String?
}

struct WechatDraftItem: Codable, Identifiable {
    var id: String { mediaId ?? UUID().uuidString }
    let mediaId: String?
    let articles: [WechatDraftArticle]
}

struct WechatDraftListResponse: Codable {
    let total: Int?
    let items: [WechatDraftItem]
    let nextOffset: Int?
}

struct WechatPublishedArticle: Codable, Identifiable {
    var id: String { (url ?? "") + (title ?? "") }
    let title: String?
    let digest: String?
    let url: String?
}

struct WechatPublishedItem: Codable {
    let articles: [WechatPublishedArticle]
}

struct WechatPublishedResponse: Codable {
    let total: Int?
    let items: [WechatPublishedItem]
    let nextOffset: Int?
}

struct WechatMaterialItem: Codable, Identifiable {
    var id: String { mediaId ?? url ?? UUID().uuidString }
    let mediaId: String?
    let type: String?
    let name: String?
    let url: String?
    let coverUrl: String?
    let description: String?
    let vid: String?
    let updatedAt: Int?
}

struct WechatMaterialResponse: Codable {
    let total: Int?
    let items: [WechatMaterialItem]
    let nextOffset: Int?
}

struct WechatVideoDetail: Codable {
    let mediaId: String?
    let title: String?
    let description: String?
    let downUrl: String?
}

struct SavedSnippet: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let body: String
}

struct DocSnapshot: Codable, Identifiable, Hashable {
    var id: Double { at }
    let at: Double
    let title: String
    let markdown: String
    let words: Int
}

struct CustomStylePreset: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let font: String?
    let size: Int?
    let color: String?
    let bg: String?
    let bold: Bool?
    let italic: Bool?
    let underline: Bool?
    let strike: Bool?
}

struct EditorPrefs: Codable {
    var themeMode: String?
    var zoom: String?
    var lastArticleId: String?
    var previewWxname: String?
    var footerTemplate: String?
    var savedSnippets: [SavedSnippet]?
    var favoriteEffects: [String]?
    var recentEffects: [String]?
    var customColors: [String]?
    var customPresets: [CustomStylePreset]?
    var snapshots: [String: [DocSnapshot]]?
}

private struct ServiceReady: Decodable {
    let workspaceRoot: String
    let port: Int
    let token: String
}

private struct SessionResponse: Decodable {
    let csrf: String
}

private struct ErrorBody: Decodable {
    let error: String?
}

class BackendClient: @unchecked Sendable {
    private var process: Process?
    private var stdinPipe: FileHandle?
    private(set) var workspaceRoot: URL?
    private(set) var baseURL: URL?
    private(set) var desktopToken: String = ""
    private(set) var sessionCookie: String = ""
    private var csrfToken: String = ""
    private var stopping = false

    var onUnexpectedTermination: (() -> Void)?

    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        return URLSession(configuration: config)
    }()

    deinit {
        stop()
    }

    var isRunning: Bool {
        process?.isRunning == true && baseURL != nil
    }

    func stop() {
        stopping = true
        try? stdinPipe?.close()
        stdinPipe = nil
        if let proc = process, proc.isRunning {
            proc.terminate()
        }
        process = nil
    }

    private static func locateBundledRuntime() -> (node: URL, workDir: URL, script: URL)? {
        guard let res = Bundle.main.resourceURL else { return nil }
        let node = res.appendingPathComponent("runtime/bin/node")
        let editorDir = res.appendingPathComponent("editor", isDirectory: true)
        let script = editorDir.appendingPathComponent("desktop/service.mjs")
        let fm = FileManager.default
        if fm.isExecutableFile(atPath: node.path), fm.fileExists(atPath: script.path) {
            return (node, editorDir, script)
        }
        return nil
    }

    private static func locateDevProjectRoot() -> URL? {
        let fm = FileManager.default
        var starts: [URL] = [
            URL(fileURLWithPath: fm.currentDirectoryPath),
            URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        ]
        var expanded: [URL] = []
        for start in starts {
            var cur = start.standardizedFileURL
            for _ in 0..<8 {
                expanded.append(cur)
                let parent = cur.deletingLastPathComponent()
                if parent.path == cur.path { break }
                cur = parent
            }
        }
        starts = expanded
        for dir in starts {
            if fm.fileExists(atPath: dir.appendingPathComponent("desktop/service.mjs").path) {
                return dir
            }
        }
        return nil
    }

    private static func locateDevNode() -> URL? {
        for path in ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"] {
            if FileManager.default.isExecutableFile(atPath: path) {
                return URL(fileURLWithPath: path)
            }
        }
        return nil
    }

    func aiLaunchConfiguration(arguments: [String]) throws -> [String: Any] {
        guard let process, process.isRunning, let node = process.executableURL,
              let directory = process.currentDirectoryURL else {
            throw NSError(domain: "WechatArticleEditor", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "请等待本地服务连接后重试"
            ])
        }
        var result: [String: Any] = [
            "command": node.path,
            "args": [directory.appendingPathComponent("cli.mjs").path] + arguments
        ]
        if let root = process.environment?["WECHAT_EDITOR_ROOT"], !root.isEmpty {
            result["env"] = ["WECHAT_EDITOR_ROOT": URL(fileURLWithPath: root, relativeTo: directory).standardizedFileURL.path]
        }
        return result
    }

    func start() async throws {
        stopping = false
        let launchSpec: (node: URL, workDir: URL, script: URL)
        let isBundled: Bool

        if let bundled = Self.locateBundledRuntime() {
            launchSpec = bundled
            isBundled = true
        } else if let root = Self.locateDevProjectRoot(), let node = Self.locateDevNode() {
            launchSpec = (node, root, root.appendingPathComponent("desktop/service.mjs"))
            isBundled = false
        } else {
            throw NSError(domain: "WechatArticleEditor", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "请检查应用是否完整，再重新打开。"
            ])
        }

        let child = Process()
        let outPipe = Pipe()
        let inPipe = Pipe()
        child.executableURL = launchSpec.node
        child.currentDirectoryURL = launchSpec.workDir
        child.arguments = [launchSpec.script.path]

        if isBundled {
            let allowed = ["HOME", "TMPDIR", "USER", "LOGNAME", "LANG", "LC_ALL", "WECHAT_EDITOR_ROOT"]
            var env = ProcessInfo.processInfo.environment.filter { allowed.contains($0.key) }
            env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
            child.environment = env
        } else {
            var env = ProcessInfo.processInfo.environment
            env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
            child.environment = env
        }

        child.standardOutput = outPipe
        child.standardError = FileHandle.nullDevice
        child.standardInput = inPipe
        child.terminationHandler = { [weak self] exited in
            DispatchQueue.main.async {
                guard let self, self.process === exited, !self.stopping else { return }
                self.baseURL = nil
                self.onUnexpectedTermination?()
            }
        }

        try child.run()
        self.process = child
        self.stdinPipe = inPipe.fileHandleForWriting

        let ready: ServiceReady = try await withCheckedThrowingContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                var data = Data()
                while data.count < 16384 {
                    let chunk = outPipe.fileHandleForReading.availableData
                    if chunk.isEmpty { break }
                    data.append(chunk)
                    if chunk.contains(10) { break }
                }
                if let issue = try? JSONDecoder().decode([String: String].self, from: data),
                   issue["error"] == "workspace" {
                    cont.resume(throwing: NSError(domain: "WechatArticleEditor", code: 10, userInfo: [
                        NSLocalizedDescriptionKey: "暂时无法打开文稿目录。请检查目录是否可访问；如果 macOS 询问是否允许访问“下载”文件夹，请选择允许，然后重试。"
                    ]))
                    return
                }
                do {
                    let decoded = try JSONDecoder().decode(ServiceReady.self, from: data)
                    cont.resume(returning: decoded)
                } catch {
                    cont.resume(throwing: NSError(domain: "WechatArticleEditor", code: 2, userInfo: [
                        NSLocalizedDescriptionKey: "未能连接随应用启动的本地服务。"
                    ]))
                }
            }
        }

        self.workspaceRoot = URL(fileURLWithPath: ready.workspaceRoot, isDirectory: true)
        self.desktopToken = ready.token
        self.baseURL = URL(string: "http://127.0.0.1:\(ready.port)")!
        try await initSession()
    }

    /// Builds a request by appending raw path segments via `URL.appendPathComponent`,
    /// which percent-encodes Chinese characters, spaces, and punctuation ONCE (never double-encoding).
    private func makeRequest(
        segments: [String],
        method: String = "GET",
        body: Data? = nil,
        queryItems: [URLQueryItem]? = nil,
        contentType: String = "application/json"
    ) throws -> URLRequest {
        guard var url = baseURL else {
            throw NSError(domain: "WechatArticleEditor", code: 3, userInfo: [NSLocalizedDescriptionKey: "服务未连接"])
        }
        for segment in segments {
            url.appendPathComponent(segment, isDirectory: false)
        }
        if let queryItems, !queryItems.isEmpty, var comps = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            comps.queryItems = queryItems
            if let built = comps.url { url = built }
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        var cookies = ["wxdesktop=\(desktopToken)"]
        if !sessionCookie.isEmpty { cookies.append(sessionCookie) }
        req.setValue(cookies.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        if method != "GET" {
            req.setValue(csrfToken, forHTTPHeaderField: "X-CSRF-Token")
            req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        req.httpBody = body
        return req
    }

    private func parseError(_ data: Data, statusCode: Int = 5, fallback: String) -> NSError {
        let msg = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error
            ?? String(data: data, encoding: .utf8)
            ?? fallback
        return NSError(domain: "WechatArticleEditor", code: statusCode, userInfo: [NSLocalizedDescriptionKey: msg])
    }

    private func decodeJSON<T: Decodable>(_ type: T.Type, req: URLRequest, fallbackError: String = "请求失败") async throws -> T {
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 5
            throw parseError(data, statusCode: code, fallback: fallbackError)
        }
        return try JSONDecoder().decode(type, from: data)
    }

    private func initSession() async throws {
        let req = try makeRequest(segments: ["api", "session"])
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw NSError(domain: "WechatArticleEditor", code: 4, userInfo: [NSLocalizedDescriptionKey: "会话初始化失败"])
        }
        if let setCookie = http.value(forHTTPHeaderField: "Set-Cookie"),
           let firstPart = setCookie.split(separator: ";").first {
            sessionCookie = String(firstPart)
        }
        let decoded = try JSONDecoder().decode(SessionResponse.self, from: data)
        csrfToken = decoded.csrf
    }

    // MARK: - Catalog, Account & Prefs

    func getCatalog() async throws -> CatalogResponse {
        try await decodeJSON(CatalogResponse.self, req: try makeRequest(segments: ["api", "catalog"]))
    }

    func getAccount() async throws -> AccountInfo {
        try await decodeJSON(AccountInfo.self, req: try makeRequest(segments: ["api", "account"]))
    }

    func refreshAccountProfile() async throws -> AccountInfo {
        let req = try makeRequest(segments: ["api", "account", "profile"], method: "POST", body: Data("{}".utf8))
        return try await decodeJSON(AccountInfo.self, req: req)
    }

    func getPrefs() async -> EditorPrefs {
        guard let req = try? makeRequest(segments: ["api", "prefs"]),
              let prefs = try? await decodeJSON(EditorPrefs.self, req: req) else {
            return EditorPrefs()
        }
        return prefs
    }

    func savePrefs(_ prefs: EditorPrefs) async {
        guard let body = try? JSONEncoder().encode(prefs),
              let req = try? makeRequest(segments: ["api", "prefs"], method: "PUT", body: body) else { return }
        _ = try? await session.data(for: req)
    }

    // MARK: - Local Articles

    func listArticles() async throws -> [ArticleSummary] {
        try await decodeJSON([ArticleSummary].self, req: try makeRequest(segments: ["api", "articles"], queryItems: [URLQueryItem(name: "view", value: "summary")]))
    }

    func loadArticle(id: String) async throws -> ArticleDocument {
        let req = try makeRequest(segments: ["api", "articles", id])
        return try await decodeJSON(ArticleDocument.self, req: req, fallbackError: "打开文稿失败")
    }

    func saveArticle(_ doc: ArticleDocument) async throws -> ArticleDocument {
        let isNew = doc.id.isEmpty
        var dict: [String: Any] = [
            "title": doc.title,
            "author": doc.author ?? "",
            "digest": doc.digest ?? "",
            "markdown": doc.markdown,
            "template": doc.template ?? "garden",
            "font": doc.font ?? "sans",
            "layout": doc.layout ?? "standard",
            "lineHeight": doc.lineHeight ?? "",
            "paragraphGap": doc.paragraphGap ?? "",
            "letterSpacing": doc.letterSpacing ?? "",
            "accentColor": doc.accentColor ?? "",
            "firstIndent": doc.firstIndent ?? "",
            "sidePadding": doc.sidePadding ?? "",
            "outputMode": doc.outputMode ?? "",
            "cover": doc.cover ?? "",
            "sourceUrl": doc.sourceUrl ?? "",
            "comments": doc.comments ?? ""
        ]
        if let crop = doc.coverCrop, !(doc.cover ?? "").isEmpty {
            dict["coverCrop"] = ["wide": crop.wide, "square": crop.square]
        } else {
            dict["coverCrop"] = NSNull()
        }
        if !isNew {
            dict["id"] = doc.id
            if let rev = doc.revision { dict["revision"] = rev }
        }
        let body = try JSONSerialization.data(withJSONObject: dict)
        let segments = isNew ? ["api", "articles"] : ["api", "articles", doc.id]
        let req = try makeRequest(segments: segments, method: isNew ? "POST" : "PUT", body: body)
        return try await decodeJSON(ArticleDocument.self, req: req, fallbackError: "保存失败")
    }

    func duplicateArticle(id: String, title: String) async throws -> ArticleDocument {
        let body = try JSONSerialization.data(withJSONObject: ["title": title])
        let req = try makeRequest(segments: ["api", "articles", id, "duplicate"], method: "POST", body: body)
        return try await decodeJSON(ArticleDocument.self, req: req, fallbackError: "复制文稿失败")
    }

    func deleteArticle(id: String) async throws {
        let req = try makeRequest(segments: ["api", "articles", id], method: "DELETE")
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw parseError(data, fallback: "删除失败")
        }
    }

    func importMarkdown(filePath: String, author: String? = nil) async throws -> ArticleDocument {
        var payload: [String: Any] = ["filePath": filePath]
        if let author, !author.isEmpty { payload["author"] = author }
        let body = try JSONSerialization.data(withJSONObject: payload)
        let req = try makeRequest(segments: ["api", "articles", "import"], method: "POST", body: body)
        return try await decodeJSON(ArticleDocument.self, req: req, fallbackError: "导入推文失败")
    }

    func previewTemplate(_ template: ArticleTemplate) async throws -> PreviewResponse {
        let body = try JSONEncoder().encode([
            "title": template.name, "markdown": template.markdown,
            "template": template.theme, "font": template.font, "layout": template.layout
        ])
        let req = try makeRequest(segments: ["api", "preview"], method: "POST", body: body)
        return try await decodeJSON(PreviewResponse.self, req: req, fallbackError: "模板预览失败")
    }

    func previewArticle(id: String) async throws -> PreviewResponse {
        let req = try makeRequest(segments: ["api", "articles", id, "preview"])
        return try await decodeJSON(PreviewResponse.self, req: req, fallbackError: "预览生成失败")
    }

    // MARK: - Assets

    func uploadAsset(articleId: String, filename: String, data: Data) async throws -> ArticleDocument {
        let req = try makeRequest(
            segments: ["api", "articles", articleId, "assets"],
            method: "POST",
            body: data,
            queryItems: [URLQueryItem(name: "name", value: filename)],
            contentType: "application/octet-stream"
        )
        return try await decodeJSON(ArticleDocument.self, req: req, fallbackError: "上传图片失败")
    }

    func loadAssetImage(articleId: String, name: String) async -> NSImage? {
        guard let req = try? makeRequest(segments: ["api", "articles", articleId, "assets", name]) else {
            return nil
        }
        guard let (data, response) = try? await session.data(for: req),
              let http = response as? HTTPURLResponse,
              http.statusCode == 200 else {
            return nil
        }
        return NSImage(data: data)
    }

    struct FramedAssetResult: Decodable {
        let doc: ArticleDocument
        let assetName: String
    }

    func frameAsset(articleId: String, name: String, style: String) async throws -> FramedAssetResult {
        let body = try JSONSerialization.data(withJSONObject: ["style": style])
        let req = try makeRequest(
            segments: ["api", "articles", articleId, "assets", name, "frame"],
            method: "POST",
            body: body
        )
        return try await decodeJSON(FramedAssetResult.self, req: req, fallbackError: "截图大片包装失败")
    }

    func deleteAsset(articleId: String, name: String) async throws -> ArticleDocument {
        let req = try makeRequest(
            segments: ["api", "articles", articleId, "assets", name],
            method: "DELETE"
        )
        return try await decodeJSON(ArticleDocument.self, req: req, fallbackError: "删除图片失败")
    }

    func renameAsset(articleId: String, oldName: String, newName: String) async throws -> ArticleDocument {
        let body = try JSONSerialization.data(withJSONObject: ["newName": newName])
        let req = try makeRequest(
            segments: ["api", "articles", articleId, "assets", oldName],
            method: "PATCH",
            body: body
        )
        return try await decodeJSON(ArticleDocument.self, req: req, fallbackError: "重命名图片失败")
    }

    // MARK: - WeChat Publish, Drafts, Published & Materials

    func syncDraft(id: String, revision: String?, retryNonPublic: Bool = false) async throws -> WechatActionResult {
        var payload: [String: Any] = [:]
        if let revision { payload["revision"] = revision }
        if retryNonPublic { payload["retryNonPublic"] = true }
        let body = try JSONSerialization.data(withJSONObject: payload)
        let req = try makeRequest(segments: ["api", "articles", id, "draft"], method: "POST", body: body)
        return try await decodeJSON(WechatActionResult.self, req: req, fallbackError: "同步草稿失败")
    }

    func publishArticle(id: String, revision: String) async throws -> WechatActionResult {
        let body = try JSONSerialization.data(withJSONObject: ["revision": revision, "confirm": true])
        let req = try makeRequest(segments: ["api", "articles", id, "publish"], method: "POST", body: body)
        return try await decodeJSON(WechatActionResult.self, req: req, fallbackError: "提交发表失败")
    }

    func queryStatus(id: String) async throws -> WechatActionResult {
        let req = try makeRequest(segments: ["api", "articles", id, "status"], method: "POST", body: Data("{}".utf8))
        return try await decodeJSON(WechatActionResult.self, req: req, fallbackError: "查询状态失败")
    }

    func sendMobilePreview(id: String, revision: String?, towxname: String) async throws -> WechatActionResult {
        var payload: [String: Any] = ["towxname": towxname]
        if let revision { payload["revision"] = revision }
        let body = try JSONSerialization.data(withJSONObject: payload)
        let req = try makeRequest(segments: ["api", "articles", id, "mobile-preview"], method: "POST", body: body)
        return try await decodeJSON(WechatActionResult.self, req: req, fallbackError: "发送手机预览失败")
    }

    func listWechatDrafts(offset: Int = 0) async throws -> WechatDraftListResponse {
        let req = try makeRequest(segments: ["api", "wechat-drafts"], queryItems: [URLQueryItem(name: "offset", value: "\(offset)")])
        return try await decodeJSON(WechatDraftListResponse.self, req: req, fallbackError: "获取微信草稿箱失败")
    }

    func deleteWechatDraft(mediaId: String) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["mediaId": mediaId])
        let req = try makeRequest(segments: ["api", "wechat-drafts", "delete"], method: "POST", body: body)
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw parseError(data, fallback: "删除云端草稿失败")
        }
    }

    func listWechatPublished(offset: Int = 0) async throws -> WechatPublishedResponse {
        let req = try makeRequest(segments: ["api", "wechat-published"], queryItems: [URLQueryItem(name: "offset", value: "\(offset)")])
        return try await decodeJSON(WechatPublishedResponse.self, req: req, fallbackError: "获取已发表文章失败")
    }

    func listWechatMaterials(offset: Int = 0, type: String = "image") async throws -> WechatMaterialResponse {
        let req = try makeRequest(
            segments: ["api", "wechat-materials"],
            queryItems: [
                URLQueryItem(name: "offset", value: "\(offset)"),
                URLQueryItem(name: "type", value: type)
            ]
        )
        return try await decodeJSON(WechatMaterialResponse.self, req: req, fallbackError: "获取微信素材库失败")
    }

    func getWechatVideoDetail(mediaId: String) async throws -> WechatVideoDetail {
        let req = try makeRequest(
            segments: ["api", "wechat-materials", "video"],
            queryItems: [URLQueryItem(name: "mediaId", value: mediaId)]
        )
        return try await decodeJSON(WechatVideoDetail.self, req: req, fallbackError: "获取微信视频详情失败")
    }
}
