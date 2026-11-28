import AppKit
import Foundation
import Darwin
import ImageIO

struct BindingIssue: LocalizedError {
    let text: String
    var ip: String? = nil
    var errorDescription: String? { text }
}

private final class NoCredentialRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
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

    static func verify(id: String, secret: String) async throws {
        var request = URLRequest(url: URL(string: "https://api.weixin.qq.com/cgi-bin/stable_token")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 18
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "grant_type": "client_credential", "appid": id, "secret": secret, "force_refresh": false
        ])
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        let session = URLSession(configuration: config, delegate: NoCredentialRedirects(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw BindingIssue(text: "没有收到微信的有效响应，请检查网络后重试。")
        }
        if let code = payload["errcode"] as? Int, code != 0 {
            throw refused(code: code, message: payload["errmsg"] as? String ?? "")
        }
        guard let token = payload["access_token"] as? String, !token.isEmpty else {
            throw BindingIssue(text: "微信没有返回连接凭据，请稍后重试。")
        }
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

    private func build() {
        panel.title = "公众号设置"
        panel.styleMask = [.titled]
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 14
        stack.edgeInsets = NSEdgeInsets(top: 26, left: 24, bottom: 18, right: 24)
        panel.contentView = stack
        panel.backgroundColor = .windowBackgroundColor
        let width: CGFloat = 348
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
        label("用管理员微信扫码登录开发者平台，在「我的业务与服务」选中公众号，进入「基础信息 → 开发密钥」。首次使用可按提示启用密钥。重置密钥会影响已接入的其他服务。")
        credentials.addArrangedSubview(NSButton(title: "打开微信开发者平台", target: self, action: #selector(openPlatform)))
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
        copyButton.title = "复制白名单 IP"
        copyButton.bezelStyle = .rounded
        copyButton.target = self
        copyButton.action = #selector(copyIP)
        stack.addArrangedSubview(copyButton)
        copyButton.isHidden = true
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
        manage.title = credentials.isHidden ? "管理绑定" : "收起设置"
        refresh.isHidden = !credentials.isHidden
        appID.stringValue = saved ?? ""
        secret.stringValue = ""
        detectedIP = nil
        copyButton.isHidden = true
        message.textColor = .secondaryLabelColor
        if credentials.isHidden { displayAccount() } else {
            message.stringValue = "切换公众号时，请填写新账号的 AppID 和 AppSecret。"
            panel.makeFirstResponder(appID)
        }
        updateAction()
        panel.setContentSize(panel.contentView!.fittingSize)
    }

    private func enableControls(_ enabled: Bool) {
        for control: NSControl in [action, refresh, manage, closeButton, appID, secret] { control.isEnabled = enabled }
    }

    @objc private func refreshProfile() {
        guard let id = saved else { return }
        enableControls(false)
        copyButton.isHidden = true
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
            panel.setContentSize(panel.contentView!.fittingSize)
        }
    }

    func controlTextDidChange(_ obj: Notification) {
        detectedIP = nil
        copyButton.isHidden = true
        message.stringValue = "验证时只连接微信官方接口。"
        message.textColor = .secondaryLabelColor
        updateAction()
    }

    private func updateAction() {
        let same = appID.stringValue.trimmingCharacters(in: .whitespacesAndNewlines) == saved
        action.title = same && secret.stringValue.isEmpty ? "验证连接" : "验证并保存绑定"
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
        enableControls(false)
        copyButton.isHidden = true
        message.textColor = .secondaryLabelColor
        message.stringValue = "正在验证微信连接…"
        Task {
            do {
                try await Task.detached {
                    let value = try entered.isEmpty ? AccountBinding.readSecret(id: id) : entered
                    try await AccountBinding.verify(id: id, secret: value)
                    if !entered.isEmpty { try AccountBinding.save(id: id, secret: value) }
                }.value
                saved = id
                secret.stringValue = ""
                secret.placeholderString = "留空验证已绑定账号，或输入新密钥"
                displayAccount()
                message.textColor = .systemGreen
                message.stringValue = entered.isEmpty ? "微信已确认连接。可以关闭此窗口，在编辑器中同步草稿。" : "微信已确认连接，绑定已保存。"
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
        detectedIP = issue?.ip
        copyButton.title = "复制白名单 IP"
        copyButton.isHidden = detectedIP == nil
        panel.setContentSize(panel.contentView!.fittingSize)
    }
}
