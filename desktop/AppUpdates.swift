import AppKit

// GitHub release tags are vMAJOR.MINOR.PATCH, optionally followed by a prerelease suffix.
struct AppVersion: Comparable {
    private let numbers: [UInt]
    private let prerelease: [String]

    init?(_ tag: String) {
        let pattern = #"^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$"#
        guard tag.range(of: pattern, options: .regularExpression) != nil else { return nil }
        let version = tag.drop(while: { $0 == "v" }).prefix(while: { $0 != "+" })
        let parts = version.split(separator: "-", maxSplits: 1)
        numbers = parts[0].split(separator: ".").compactMap { UInt($0) }
        guard numbers.count == 3 else { return nil }
        prerelease = parts.count == 2 ? parts[1].components(separatedBy: ".") : []
    }

    static func < (lhs: Self, rhs: Self) -> Bool {
        if lhs.numbers != rhs.numbers { return lhs.numbers.lexicographicallyPrecedes(rhs.numbers) }
        if rhs.prerelease.isEmpty { return !lhs.prerelease.isEmpty }
        if lhs.prerelease.isEmpty { return false }
        for (a, b) in zip(lhs.prerelease, rhs.prerelease) where a != b {
            switch (UInt(a), UInt(b)) {
            case let (x?, y?): return x < y
            case (_?, nil): return true
            case (nil, _?): return false
            default: return a < b
            }
        }
        return lhs.prerelease.count < rhs.prerelease.count
    }
}

struct EditorRelease {
    static let page = URL(string: "https://github.com/alexkwok213/wechat-article-editor/releases")!
    let tag: String
    let version: AppVersion
    var url: URL { Self.page.appendingPathComponent("tag").appendingPathComponent(tag) }

    static func newest(in data: Data) throws -> Self? {
        let xml = try XMLDocument(data: data, options: .nodeLoadExternalEntitiesNever)
        guard let root = xml.rootElement(), root.localName == "feed", root.uri == "http://www.w3.org/2005/Atom" else {
            throw URLError(.cannotParseResponse)
        }
        let prefix = page.absoluteString + "/tag/"
        let links = try root.nodes(forXPath: "./*[local-name()='entry']/*[local-name()='link' and @rel='alternate']/@href")
        return links.compactMap { node -> Self? in
            guard let href = node.stringValue, href.hasPrefix(prefix),
                  let tag = String(href.dropFirst(prefix.count)).removingPercentEncoding,
                  let version = AppVersion(tag) else { return nil }
            return Self(tag: tag, version: version)
        }.max { $0.version < $1.version }
    }

    static func fetch() async throws -> Self? {
        var request = URLRequest(url: page.appendingPathExtension("atom"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue("application/atom+xml", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try newest(in: data)
    }
}

@MainActor
final class AppUpdates: NSObject {
    private let defaults = UserDefaults.standard
    private let interval: TimeInterval = 24 * 60 * 60
    private weak var window: NSWindow?
    private var checking = false
    private var manuallyRequested = false
    private var alert: NSAlert?
    private var destination = EditorRelease.page
    private var enabled: Bool { defaults.object(forKey: "automaticUpdateChecks") as? Bool ?? true }
    private var installed: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "未知" }

    func addMenuItems(to menu: NSMenu) {
        menu.addItem(withTitle: "检查更新…", action: #selector(checkManually), keyEquivalent: "").target = self
        let toggle = menu.addItem(withTitle: "自动检查更新", action: #selector(toggleAutomatic(_:)), keyEquivalent: "")
        toggle.target = self
        toggle.state = enabled ? .on : .off
    }

    func start(in window: NSWindow) {
        self.window = window
        checkIfDue()
        Timer.scheduledTimer(withTimeInterval: 3600, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.checkIfDue() }
        }
    }

    func checkIfDue() {
        guard window != nil, enabled, !checking, NSApp.isActive else { return }
        let lastCheck = defaults.object(forKey: "lastUpdateCheck") as? Date ?? .distantPast
        if Date().timeIntervalSince(lastCheck) >= interval || lastCheck > Date() { check() }
    }

    @objc private func toggleAutomatic(_ sender: NSMenuItem) {
        defaults.set(!enabled, forKey: "automaticUpdateChecks")
        sender.state = enabled ? .on : .off
        checkIfDue()
    }

    @objc private func checkManually() {
        guard let window, window.attachedSheet == nil else { return }
        manuallyRequested = true
        show("正在检查更新…", message: "当前版本为 " + installed + "。正在读取 GitHub 发布记录。")
        if !checking { check() }
    }

    private func check() {
        checking = true
        defaults.set(Date(), forKey: "lastUpdateCheck")
        Task {
            defer { checking = false; manuallyRequested = false }
            do {
                let release = try await EditorRelease.fetch()
                guard let current = AppVersion(installed) else { throw URLError(.cannotParseResponse) }
                guard let release else {
                    if alert != nil { show("暂无可比较的版本", message: "当前版本为 " + installed + "。GitHub 发布记录中暂未找到可识别的版本号。") }
                    return
                }
                let newer = current < release.version
                if alert == nil {
                    guard newer, !manuallyRequested, enabled, defaults.string(forKey: "notifiedRelease") != release.tag else { return }
                }
                show(newer ? "有可用更新" : "没有发现更新",
                     message: "当前版本为 " + installed + "。GitHub 发布版本为 " + release.tag + "。",
                     url: release.url)
                if newer { defaults.set(release.tag, forKey: "notifiedRelease") }
            } catch {
                if alert != nil { show("未能检查更新", message: "当前版本为 " + installed + "。请稍后重试，或打开 GitHub 发布页。") }
            }
        }
    }

    private func show(_ title: String, message: String, url: URL = EditorRelease.page) {
        guard let window else { return }
        destination = url
        let panel = alert ?? NSAlert()
        panel.messageText = title
        panel.informativeText = message
        if alert != nil { panel.layout(); return }
        panel.addButton(withTitle: "好")
        panel.addButton(withTitle: "查看发布页")
        alert = panel
        panel.beginSheetModal(for: window) { [weak self] result in
            guard let self else { return }
            self.alert = nil
            if result == .alertSecondButtonReturn { NSWorkspace.shared.open(self.destination) }
        }
    }
}
