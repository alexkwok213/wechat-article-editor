import AppKit
import Foundation
import Darwin
import ImageIO

struct BindingIssue: LocalizedError {
    let text: String
    var ip: String? = nil
    var errorDescription: String? { text }
}

struct WechatRoute: Codable {
    var mode: String?
    var ssh: String?
    var savedSSH: String?

    static var file: URL { AccountBinding.config.deletingLastPathComponent().appendingPathComponent("wechat-egress.json") }
    static func load() -> WechatRoute {
        guard FileManager.default.fileExists(atPath: file.path) else { return WechatRoute(mode: "direct") }
        guard let data = try? Data(contentsOf: file), let value = try? JSONDecoder().decode(Self.self, from: data),
              (value.mode == "direct" && value.ssh == nil) || ((value.mode == "ssh" || value.mode == nil) && value.ssh != nil)
        else { return WechatRoute(mode: "invalid") }
        return value
    }
    var label: String {
        if mode == "invalid" { return "连接配置异常" }
        if let ssh { return "自有服务器 · " + String(ssh.split(separator: "@").last ?? "") }
        return "本机直连"
    }
    func save() throws {
        let path = Self.file
        let manager = FileManager.default
        try manager.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let temp = path.deletingLastPathComponent().appendingPathComponent(UUID().uuidString)
        defer { try? manager.removeItem(at: temp) }
        guard manager.createFile(atPath: temp.path, contents: try JSONEncoder().encode(self), attributes: [.posixPermissions: 0o600]),
              rename(temp.path, path.path) == 0 else { throw BindingIssue(text: "无法保存连接设置，请检查配置目录权限。") }
    }
}

enum AccountBinding {
    static let service = "local.wechat-article-editor"
    static let config = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent(".config/wechat-article-editor/account.json")

    static func validID(_ id: String) -> Bool {
        id.utf8.count == 18 && id.range(of: "^wx[0-9a-fA-F]{16}$", options: .regularExpression) != nil
    }

    static func validSecret(_ value: String) -> Bool {
        (1...256).contains(value.utf8.count) && value.utf8.allSatisfy { (33...126).contains($0) }
    }

    static func savedID() -> String? {
        guard let data = try? Data(contentsOf: config),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: String],
              let id = object["appId"], validID(id) else { return nil }
        return id
    }

    static func readSecret(id: String) throws -> String {
        guard validID(id) else { throw BindingIssue(text: "请输入以 wx 开头的完整 AppID。") }
        let task = Process(), output = Pipe()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        task.arguments = ["find-generic-password", "-s", service, "-a", id, "-w"]
        task.standardOutput = output
        task.standardError = FileHandle.nullDevice
        try task.run()
        let data = output.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        guard task.terminationStatus == 0, let value = String(data: data, encoding: .utf8),
              !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw BindingIssue(text: "无法读取已保存的密钥。请解锁登录钥匙串，或在下方重新输入 AppSecret。")
        }
        return value.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func writeSecret(id: String, secret: String) throws {
        guard validID(id), validSecret(secret) else {
            throw BindingIssue(text: "请核对 AppID 和 AppSecret 后重试。")
        }
        // Keep the secret out of process arguments. An anonymous pipe feeds a single
        // command to Apple's security tool. Hex encoding keeps data out of its command grammar.
        let hex = secret.utf8.map { String(format: "%02x", $0) }.joined()
        let task = Process(), input = Pipe()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        task.arguments = ["-i", "-q"]
        task.standardInput = input
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        try task.run()
        try input.fileHandleForWriting.write(contentsOf: Data("add-generic-password -U -a \(id) -s \(service) -l \"公众号编辑器 · 微信 AppSecret\" -X \(hex)\n".utf8))
        try input.fileHandleForWriting.close()
        task.waitUntilExit()
        guard task.terminationStatus == 0, try readSecret(id: id) == secret else {
            throw BindingIssue(text: "密钥保存失败。请解锁登录钥匙串后重试。")
        }
    }

    static func save(id: String, secret: String) throws {
        let sameID = savedID() == id
        let parent = config.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true,
                                               attributes: [.posixPermissions: 0o700])
        try writeSecret(id: id, secret: secret)
        if !sameID {
            let data = try JSONSerialization.data(withJSONObject: ["appId": id])
            try data.write(to: config, options: .atomic)
        }
    }

    static func refused(code: Int, message: String) -> BindingIssue {
        switch code {
        case 40164:
            var address: String?
            if let match = message.range(of: #"(?i)invalid ip\s+([a-f0-9.:]+)"#, options: .regularExpression) {
                let candidate = String(message[match]).split(whereSeparator: { $0.isWhitespace }).last.map(String.init) ?? ""
                var v4 = in_addr(), v6 = in6_addr()
                if inet_pton(AF_INET, candidate, &v4) == 1 || inet_pton(AF_INET6, candidate, &v6) == 1 { address = candidate }
            }
            return BindingIssue(text: "微信要求设置 IP 白名单。请在开发密钥页保留已有条目，新增\(address.map { " " + $0 } ?? "本机出口 IP")，保存后再验证。", ip: address)
        case 40013: return BindingIssue(text: "微信未识别此 AppID，请核对选中的公众号。")
        case 40125, 40001: return BindingIssue(text: "微信未接受这组凭据，请核对公众号和当前有效的 AppSecret。")
        case 45009: return BindingIssue(text: "微信接口调用次数已达上限，请稍后验证。")
        default: return BindingIssue(text: "微信返回错误 \(code)，请检查公众号的开发权限后重试。")
        }
    }

    static func probe(_ fields: [String:String]) throws -> [String:Any] {
        guard let root = Bundle.main.resourceURL else { throw BindingIssue(text: "无法定位内置连接工具。") }
        let task = Process(), input = Pipe(), output = Pipe()
        task.executableURL = root.appendingPathComponent("runtime/bin/node")
        task.arguments = [root.appendingPathComponent("editor/lib/connection-check.mjs").path]
        task.environment = ["PATH":"/usr/bin:/bin:/usr/sbin:/sbin", "HOME":NSHomeDirectory()]
        task.standardInput = input
        task.standardOutput = output
        task.standardError = FileHandle.nullDevice
        try task.run()
        try input.fileHandleForWriting.write(contentsOf: JSONSerialization.data(withJSONObject: fields))
        try input.fileHandleForWriting.close()
        let result = output.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        guard task.terminationStatus == 0, let object = try? JSONSerialization.jsonObject(with: result) as? [String:Any],
              object["failed"] == nil else {
            throw BindingIssue(text: fields["ssh"] == nil ? "连接失败，请检查本机网络后重试。" : "连接失败。请确认已在本机信任服务器指纹，可用默认 SSH 密钥登录并转发微信请求。")
        }
        return object
    }

    static func verify(id: String, secret: String, route: WechatRoute) throws {
        var fields = ["id": id, "secret": secret]
        fields["ssh"] = route.ssh
        let payload = try probe(fields)
        if let code = payload["code"] as? Int {
            throw refused(code: code, message: "invalid ip " + (payload["ip"] as? String ?? ""))
        }
        guard payload["ok"] as? Bool == true else { throw BindingIssue(text: "微信未确认连接，请稍后再试。") }
    }

}

// The desktop service and the bundled CLI share a cache keyed by the complete AppID.
private struct AccountProfile: Decodable {
    let appId: String
    let name: String
    let source: String
    let avatarDataUrl: String?

    static func cached(_ id: String) -> AccountProfile? {
        guard AccountBinding.validID(id) else { return nil }
        let url = AccountBinding.config.deletingLastPathComponent()
            .appendingPathComponent("profiles/\(id).json")
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 2 * 1024 * 1024,
              let data = try? Data(contentsOf: url), let profile = try? JSONDecoder().decode(Self.self, from: data),
              profile.appId == id, profile.source == "wechat", !profile.name.isEmpty else { return nil }
        return profile
    }

    var image: NSImage? {
        guard let value = avatarDataUrl, let comma = value.firstIndex(of: ","),
              ["data:image/png;base64", "data:image/jpeg;base64"].contains(String(value[..<comma])),
              let data = Data(base64Encoded: String(value[value.index(after: comma)...])),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: 160
              ] as CFDictionary) else { return nil }
        return NSImage(cgImage: thumb, size: NSSize(width: thumb.width, height: thumb.height))
    }

    static func refresh() throws {
        guard let main = Bundle.main.executableURL else { throw BindingIssue(text: "找不到应用内的账号工具。") }
        let task = Process()
        task.executableURL = main.deletingLastPathComponent().appendingPathComponent("wechat-article")
        task.arguments = ["account", "--refresh"]
        var environment = ProcessInfo.processInfo.environment
        environment.removeValue(forKey: "WECHAT_APP_ID")
        environment.removeValue(forKey: "WECHAT_APP_SECRET")
        environment.removeValue(forKey: "NODE_OPTIONS")
        task.environment = environment
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        try task.run()
        task.waitUntilExit()
        guard task.terminationStatus == 0 else { throw BindingIssue(text: "未能更新微信账号资料，可检查网络和账号权限后重试。") }
    }
}

@MainActor
final class AccountSetup: NSObject, NSTextFieldDelegate {
    static var hasConfiguration: Bool { AccountBinding.savedID() != nil }
    private static var active: AccountSetup?

    static func present(parent: NSWindow, onSaved: @escaping () -> Void) {
        guard active == nil, parent.attachedSheet == nil else { return }
        let sheet = AccountSetup()
        active = sheet
        sheet.onSaved = onSaved
        sheet.build()
        parent.beginSheet(sheet.panel) { _ in
            sheet.secret.stringValue = ""
            active = nil
        }
        if let id = sheet.saved, AccountProfile.cached(id) == nil { sheet.refreshProfile() }
    }

    private var onSaved: (() -> Void)?
    private var saved = AccountBinding.savedID()
    private var detectedIP: String?
    private let panel = NSPanel()
    private let appID = NSTextField()
    private let secret = NSSecureTextField()
    private let message = NSTextField(wrappingLabelWithString: "")
    private let action = NSButton()
    private let closeButton = NSButton()
    private let copyButton = NSButton()

    private let identity = NSStackView()
    private let credentials = NSStackView()
    private var groupHeight: NSLayoutConstraint?
    private let avatar = NSImageView()
    private let accountName = NSTextField(labelWithString: "")
    private let accountHint = NSTextField(labelWithString: "")
    private let manage = NSButton()
    private let refresh = NSButton()

    private let routePicker = NSSegmentedControl(labels: ["本机直连", "自有服务器"], trackingMode: .selectOne, target: nil, action: nil)
    private let serverRow = NSStackView()
    private let host = NSTextField()
    private let user = NSTextField()
    private let routeTip = NSTextField(wrappingLabelWithString: "")
    private let activeRoute = NSTextField(labelWithString: "")
    private let lookup = NSButton()
    private let ipLabel = NSTextField(labelWithString: "")
    private var stored = WechatRoute.load()

    private func buildRoute(_ stack: NSStackView, width: CGFloat) {
        let box = NSStackView()
        box.orientation = .vertical
        box.alignment = .leading
        box.spacing = 8
        let heading = NSStackView()
        let title = NSTextField(labelWithString: "连接方式与 IP 白名单")
        title.font = .boldSystemFont(ofSize: 13)
        heading.addArrangedSubview(title)
        heading.addArrangedSubview(NSView())
        let platform = NSButton(title: "微信开发者平台 ↗", target: self, action: #selector(openPlatform))
        platform.isBordered = false
        platform.contentTintColor = .linkColor
        heading.addArrangedSubview(platform)
        box.addArrangedSubview(heading)
        routePicker.target = self
        routePicker.action = #selector(routeChanged)
        routePicker.segmentDistribution = .fillEqually
        routePicker.selectedSegment = stored.ssh == nil ? 0 : 1
        box.addArrangedSubview(routePicker)
        let parts = (stored.ssh ?? stored.savedSSH ?? "").components(separatedBy: "@")
        if parts.count == 2 { user.stringValue = parts[0]; host.stringValue = parts[1] }
        host.placeholderString = "服务器公网 IPv4"
        user.placeholderString = "SSH 用户名"
        host.setAccessibilityLabel("服务器公网 IPv4")
        user.setAccessibilityLabel("SSH 用户名")
        user.delegate = self
        host.delegate = self
        serverRow.addArrangedSubview(host)
        serverRow.addArrangedSubview(user)
        host.widthAnchor.constraint(equalTo: serverRow.widthAnchor, multiplier: 0.58).isActive = true
        box.addArrangedSubview(serverRow)
        let ipRow = NSStackView()
        ipLabel.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
        ipLabel.isSelectable = true
        ipRow.addArrangedSubview(ipLabel)
        ipRow.addArrangedSubview(NSView())
        lookup.title = "检测公网 IP"
        lookup.target = self
        lookup.action = #selector(lookupIP)
        lookup.bezelStyle = .rounded
        ipRow.addArrangedSubview(lookup)
        copyButton.title = "复制 IP"
        copyButton.bezelStyle = .rounded
        copyButton.target = self
        copyButton.action = #selector(copyIP)
        ipRow.addArrangedSubview(copyButton)
        box.addArrangedSubview(ipRow)
        for field in [activeRoute, routeTip] {
            field.font = .systemFont(ofSize: 12)
            field.textColor = .secondaryLabelColor
            box.addArrangedSubview(field)
        }
        for view in [heading,routePicker,serverRow,ipRow,routeTip,activeRoute] as [NSView] {
            view.widthAnchor.constraint(equalToConstant: width).isActive = true
        }
        stack.addArrangedSubview(box)
        updateRoute()
    }

    private func updateRoute() {
        let remote = routePicker.selectedSegment == 1
        serverRow.isHidden = !remote
        lookup.isHidden = remote
        let address = host.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        var ipv4 = in_addr()
        detectedIP = remote && inet_pton(AF_INET, address, &ipv4) == 1 ? address : nil
        copyButton.title = "复制 IP"
        copyButton.isHidden = detectedIP == nil
        ipLabel.stringValue = remote ? "服务器地址  " + (detectedIP ?? "待填写") : "本机公网 IP  待检测"
        activeRoute.stringValue = "当前生效 · " + stored.label
        routeTip.stringValue = remote
            ? "通过 SSH 22 端口连接，使用本机默认密钥。请先确认主机指纹，建议使用专用账号。白名单以微信验证时返回的出口 IP 为准。"
            : "检测时仅向 ipify.org 查询公网 IP。换网络或代理后地址可能变化，白名单以微信验证结果为准。"
    }

    @objc private func routeChanged() {
        updateRoute()
        message.textColor = .secondaryLabelColor
        message.stringValue = "验证成功后应用新设置，关闭窗口可放弃未保存的更改。"
        updateAction()
        panel.setContentSize(panel.contentView!.fittingSize)
    }

    private func selection() throws -> WechatRoute {
        if routePicker.selectedSegment == 0 { return WechatRoute(mode: "direct", savedSSH: stored.ssh ?? stored.savedSSH) }
        let address = host.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let login = user.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        var ip = in_addr()
        guard inet_pton(AF_INET, address, &ip) == 1 else { throw BindingIssue(text: "请填写服务器的公网 IPv4 地址。") }
        guard login.range(of: "^[a-z_][a-z0-9_-]{0,31}$", options: .regularExpression) != nil
        else { throw BindingIssue(text: "请填写有效的 SSH 用户名。") }
        return WechatRoute(mode: "ssh", ssh: login + "@" + address)
    }

    @objc private func lookupIP() {
        enableControls(false)
        detectedIP = nil
        copyButton.isHidden = true
        ipLabel.stringValue = "正在检测公网 IP…"
        message.textColor = .secondaryLabelColor
        message.stringValue = "仅查询地址，不会切换连接方式。"
        Task {
            do {
                let ip = try await Task.detached {
                    guard let ip = try AccountBinding.probe(["lookup":"1"])["ip"] as? String else { throw BindingIssue(text:"未能检测到公网 IP。") }
                    return ip
                }.value
                detectedIP = ip
                ipLabel.stringValue = "参考公网 IP  " + ip
                copyButton.title = "复制 IP"
                copyButton.isHidden = false
            } catch {
                ipLabel.stringValue = "检测不可用"
                message.stringValue = "可直接验证微信连接。若白名单缺少当前地址，将显示微信返回的 IP。"
            }
            enableControls(true)
            updateAction()
            panel.setContentSize(panel.contentView!.fittingSize)
        }
    }

    private func build() {
        panel.title = "公众号设置"
        panel.styleMask = [.titled]
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 10
        stack.edgeInsets = NSEdgeInsets(top: 26, left: 24, bottom: 18, right: 24)
        panel.contentView = stack
        panel.backgroundColor = .windowBackgroundColor
        let width: CGFloat = 410
        identity.orientation = .vertical
        identity.alignment = .centerX
        identity.spacing = 6
        avatar.imageScaling = .scaleProportionallyUpOrDown
        avatar.wantsLayer = true
        avatar.layer?.cornerRadius = 32
        avatar.layer?.masksToBounds = true
        avatar.widthAnchor.constraint(equalToConstant: 64).isActive = true
        avatar.heightAnchor.constraint(equalToConstant: 64).isActive = true
        avatar.contentTintColor = .secondaryLabelColor
        avatar.setAccessibilityLabel("公众号头像")
        identity.addArrangedSubview(avatar)
        identity.setCustomSpacing(10, after: avatar)
        accountName.font = .systemFont(ofSize: 22, weight: .semibold)
        accountName.alignment = .center
        accountName.lineBreakMode = .byTruncatingTail
        accountName.widthAnchor.constraint(lessThanOrEqualToConstant: width).isActive = true
        accountHint.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        accountHint.textColor = .secondaryLabelColor
        identity.addArrangedSubview(accountName)
        identity.addArrangedSubview(accountHint)
        stack.addArrangedSubview(identity)

        credentials.orientation = .vertical
        credentials.alignment = .leading
        credentials.spacing = 9
        func label(_ text: String, bold: Bool = false) {
            let view = NSTextField(wrappingLabelWithString: text)
            view.font = bold ? .boldSystemFont(ofSize: 13) : .systemFont(ofSize: 13)
            credentials.addArrangedSubview(view)
            view.widthAnchor.constraint(equalToConstant: width).isActive = true
        }
        if saved == nil {
            let title = NSTextField(labelWithString: "连接微信公众号")
            title.font = .systemFont(ofSize: 21, weight: .semibold)
            credentials.addArrangedSubview(title)
        }
        label("请从微信开发者平台的「基础信息 → 开发密钥」复制凭据。重置密钥可能影响其他服务。")
        label("AppID", bold: true)
        appID.stringValue = saved ?? ""
        appID.placeholderString = "wx 开头的 18 位开发者 ID"
        appID.delegate = self
        credentials.addArrangedSubview(appID)
        label("AppSecret", bold: true)
        secret.placeholderString = saved == nil ? "输入开发者密码，将保存到本机钥匙串" : "留空验证已绑定账号，或输入新密钥"
        secret.delegate = self
        credentials.addArrangedSubview(secret)
        for field in [appID, secret] { field.widthAnchor.constraint(equalToConstant: width).isActive = true }
        stack.addArrangedSubview(credentials)
        buildRoute(stack, width: width)
        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 1
        rows.edgeInsets = NSEdgeInsets(top: 5, left: 7, bottom: 5, right: 7)
        let group = NSBox()
        group.boxType = .custom
        group.titlePosition = .noTitle
        group.cornerRadius = 11
        group.borderWidth = 1
        group.borderColor = .separatorColor
        group.fillColor = .controlBackgroundColor
        group.contentViewMargins = .zero
        group.contentView = rows
        for (button, title, symbol, selector) in [
            (action, "验证连接", "checkmark.shield", #selector(check)),
            (refresh, "刷新微信资料", "arrow.clockwise", #selector(refreshProfile)),
            (manage, "管理绑定", "gearshape", #selector(toggleCredentials))
        ] {
            button.title = title
            button.bezelStyle = .recessed
            button.showsBorderOnlyWhileMouseInside = true
            button.alignment = .left
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
            button.imagePosition = .imageLeading
            button.imageHugsTitle = true
            button.font = .systemFont(ofSize: 13, weight: .medium)
            button.contentTintColor = .labelColor
            button.target = self
            button.action = selector
            rows.addArrangedSubview(button)
            button.widthAnchor.constraint(equalToConstant: width - 16).isActive = true
            button.heightAnchor.constraint(equalToConstant: 32).isActive = true
        }
        stack.addArrangedSubview(group)
        group.widthAnchor.constraint(equalToConstant: width).isActive = true
        groupHeight = group.heightAnchor.constraint(equalToConstant: 110)
        groupHeight?.isActive = true


        message.textColor = .secondaryLabelColor
        message.font = .systemFont(ofSize: 12)
        message.isSelectable = true
        stack.addArrangedSubview(message)
        message.widthAnchor.constraint(equalToConstant: width).isActive = true
        let footer = NSStackView()
        let spacer = NSView()
        footer.addArrangedSubview(spacer)
        closeButton.title = "完成"
        closeButton.bezelStyle = .rounded
        closeButton.target = self
        closeButton.action = #selector(close)
        footer.addArrangedSubview(closeButton)
        stack.addArrangedSubview(footer)
        footer.widthAnchor.constraint(equalToConstant: width).isActive = true
        displayAccount()
        panel.initialFirstResponder = saved == nil ? appID : closeButton
    }

    private func displayAccount() {
        let profile = saved.flatMap(AccountProfile.cached)
        accountName.stringValue = profile?.name ?? "已绑定公众号"
        accountHint.stringValue = saved.map { "已绑定 · AppID \($0.prefix(4))••••\($0.suffix(4))" } ?? ""
        avatar.image = profile?.image ?? NSImage(systemSymbolName: "person.crop.circle.fill", accessibilityDescription: "默认头像")
        identity.isHidden = saved == nil
        credentials.isHidden = saved != nil
        manage.isHidden = saved == nil
        refresh.isHidden = saved == nil
        manage.title = "管理绑定"
        message.textColor = .secondaryLabelColor
        message.stringValue = saved == nil ? "验证时只连接微信官方接口。" : (profile == nil ? "尚未获取此公众号的微信资料。" : "账号资料来自微信。")
        updateAction()
        panel.setContentSize(panel.contentView!.fittingSize)
    }

    @objc private func toggleCredentials() {
        credentials.isHidden.toggle()
        identity.isHidden = !credentials.isHidden
        manage.title = credentials.isHidden ? "管理绑定" : "收起设置"
        refresh.isHidden = !credentials.isHidden
        appID.stringValue = saved ?? ""
        secret.stringValue = ""
        updateRoute()
        message.textColor = .secondaryLabelColor
        if credentials.isHidden { displayAccount() } else {
            message.stringValue = "切换公众号时，请填写新账号的 AppID 和 AppSecret。"
            panel.makeFirstResponder(appID)
        }
        updateAction()
        panel.setContentSize(panel.contentView!.fittingSize)
    }

    private func enableControls(_ enabled: Bool) {
        for control: NSControl in [action, refresh, manage, closeButton, appID, secret, user, host, routePicker, lookup, copyButton] { control.isEnabled = enabled }
    }

    @objc private func refreshProfile() {
        guard let id = saved else { return }
        enableControls(false)
        message.textColor = .secondaryLabelColor
        message.stringValue = "正在读取微信账号资料…"
        Task {
            do {
                try await Task.detached { try AccountProfile.refresh() }.value
                guard AccountBinding.savedID() == id, AccountProfile.cached(id) != nil else {
                    throw BindingIssue(text: "当前资料未就绪，请重新打开公众号设置。")
                }
                displayAccount()
                onSaved?()
            } catch { showIssue(error) }
            enableControls(true)
            updateAction()
            panel.setContentSize(panel.contentView!.fittingSize)
        }
    }

    func controlTextDidChange(_ obj: Notification) {
        if let field = obj.object as? NSTextField, field === host || field === user {
            routeChanged()
            return
        }
        message.stringValue = "验证时只连接微信官方接口。"
        message.textColor = .secondaryLabelColor
        updateAction()
    }

    private func updateAction() {
        let same = appID.stringValue.trimmingCharacters(in: .whitespacesAndNewlines) == saved
        let changed = (try? selection().ssh) != stored.ssh || stored.mode == "invalid" || (routePicker.selectedSegment == 1 && stored.ssh == nil)
        action.title = same && secret.stringValue.isEmpty ? (changed ? "验证并应用连接方式" : "验证微信连接") : "验证并保存绑定"
        refresh.isEnabled = action.isEnabled && !changed
        closeButton.keyEquivalent = "\u{1b}"
        action.keyEquivalent = credentials.isHidden ? "" : "\r"
        panel.defaultButtonCell = (credentials.isHidden ? closeButton.cell : action.cell) as? NSButtonCell
        groupHeight?.constant = 12 + CGFloat([action, refresh, manage].filter { !$0.isHidden }.count) * 33
    }

    @objc private func openPlatform() {
        NSWorkspace.shared.open(URL(string: "https://developers.weixin.qq.com/platform/")!)
    }

    @objc private func copyIP() {
        if let ip = detectedIP {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(ip, forType: .string)
            copyButton.title = "IP 已复制"
        }
    }

    @objc private func close() {
        panel.sheetParent?.endSheet(panel)
    }

    @objc private func check() {
        let id = appID.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let entered = secret.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard AccountBinding.validID(id) else { return showIssue(BindingIssue(text: "AppID 应为 wx 开头、共 18 位，请从公众号的 AppID 一行复制。")) }
        guard !entered.isEmpty || id == saved else { return showIssue(BindingIssue(text: "请为这个公众号输入 AppSecret。")) }
        guard entered.isEmpty || (AccountBinding.validSecret(entered) && entered != id) else { return showIssue(BindingIssue(text: "请核对 AppSecret 一栏的开发者密码。")) }
        let route: WechatRoute
        do { route = try selection() } catch { showIssue(error); return }
        enableControls(false)
        message.textColor = .secondaryLabelColor
        message.stringValue = "正在验证 · " + route.label
        Task {
            do {
                try await Task.detached {
                    let value = try entered.isEmpty ? AccountBinding.readSecret(id: id) : entered
                    try AccountBinding.verify(id: id, secret: value, route: route)
                    if !entered.isEmpty { try AccountBinding.save(id: id, secret: value) }
                    try route.save()
                }.value
                stored = route
                activeRoute.stringValue = "当前生效 · " + route.label
                saved = id
                secret.stringValue = ""
                secret.placeholderString = "留空验证已绑定账号，或输入新密钥"
                displayAccount()
                message.textColor = .systemGreen
                message.stringValue = "微信已确认连接，设置已保存。同步草稿将使用" + route.label + "。"
                onSaved?()
                if !entered.isEmpty || AccountProfile.cached(id) == nil { refreshProfile(); return }
            } catch {
                showIssue(error)
            }
            enableControls(true)
            updateAction()
            panel.setContentSize(panel.contentView!.fittingSize)
        }
    }

    private func showIssue(_ error: Error) {
        let issue = error as? BindingIssue
        message.textColor = .systemRed
        message.stringValue = issue?.text ?? (error is URLError ? "连接微信超时或网络不可用，请稍后再试。" : "操作未完成。请检查本机钥匙串和配置目录的访问权限。")
        if let ip = issue?.ip {
            detectedIP = ip
            ipLabel.stringValue = "微信识别的出口 IP  " + ip
            copyButton.title = "复制 IP"
        }
        copyButton.isHidden = detectedIP == nil
        panel.setContentSize(panel.contentView!.fittingSize)
    }
}
