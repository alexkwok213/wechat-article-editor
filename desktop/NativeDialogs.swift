import AppKit
import SwiftUI

struct ArticleTemplateSheet: View {
    let model: WorkspaceModel
    let template: ArticleTemplate
    @Environment(\.dismiss) private var dismiss
    @State private var html: String?
    @State private var errorMessage: String?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text(template.name).font(.headline)
                    Text(template.description).font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button("关闭") { dismiss() }.editorActionStyle()
            }
            .padding(16)
            Divider()
            Group {
                if let html {
                    WechatPreviewWebView(html: html)
                } else if let errorMessage {
                    VStack(spacing: 10) {
                        Text(errorMessage).foregroundStyle(.secondary)
                        Button("重新预览") { Task { await loadPreview() } }.editorActionStyle()
                    }
                } else {
                    ProgressView("正在排版…")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            HStack {
                if let theme = WechatThemePreset(rawValue: template.theme) {
                    Text(theme.displayName).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Button("插入当前文章") {
                    dismiss()
                    model.insertMarkdownBlock(template.markdown)
                    model.showToast("已插入「\(template.name)」")
                }
                .editorActionStyle()
                .help("沿用当前文章的主题")
                Button("按模板新建") {
                    dismiss()
                    Task { await model.createNewArticle(from: template) }
                }
                .editorActionStyle(prominent: true)
            }
            .padding(16)
        }
        .frame(width: 472, height: 510)
        .task(id: template.id) { await loadPreview() }
    }

    private func loadPreview() async {
        errorMessage = nil
        do {
            html = try await model.backend.previewTemplate(template).html
        } catch {
            if !Task.isCancelled { errorMessage = error.localizedDescription }
        }
    }
}

// MARK: - Preflight Engine (Checks, External Links -> Footnotes, Typography Normalize)

struct PreflightItem: Identifiable {
    enum Level { case ok, warn, error }
    let id = UUID()
    let level: Level
    let message: String
}

enum PreflightEngine {
    static func runChecks(title: String, digest: String, cover: String, markdown: String) -> (items: [PreflightItem], externalLinksCount: Int, needsNormalize: Bool) {
        var items: [PreflightItem] = []
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let titleLength = t.unicodeScalars.count
        if t.isEmpty {
            items.append(PreflightItem(level: .error, message: "未填写文章标题（发表前必填）。"))
        } else if titleLength > 64 {
            items.append(PreflightItem(level: .error, message: "标题当前 \(titleLength) 字，超过 64 字上限。"))
        } else {
            items.append(PreflightItem(level: .ok, message: "标题长度符合规范（\(titleLength)/64 字）。"))
        }

        let d = digest.trimmingCharacters(in: .whitespacesAndNewlines)
        if d.isEmpty {
            items.append(PreflightItem(level: .warn, message: "未填写文章摘要，微信将自动截取正文前段。"))
        } else if d.count > 120 {
            items.append(PreflightItem(level: .error, message: "摘要当前 \(d.count) 字，超过微信 120 字上限。"))
        } else {
            items.append(PreflightItem(level: .ok, message: "摘要长度符合规范（\(d.count)/120 字）。"))
        }

        if cover.isEmpty {
            items.append(PreflightItem(level: .warn, message: "尚未设置文章封面（同步微信草稿前需选择封面图）。"))
        } else {
            items.append(PreflightItem(level: .ok, message: "已设置封面图片：\(cover)"))
        }

        let chars = markdown.count
        if chars >= 19500 {
            items.append(PreflightItem(level: .error, message: "正文字符数 \(chars)，已接近或超过微信 20,000 字符上限。"))
        } else {
            items.append(PreflightItem(level: .ok, message: "正文字符数正常（\(chars) / 20,000 字符）。"))
        }

        let extCount = convertExternalLinksToFootnotes(markdown).count
        if extCount > 0 {
            items.append(PreflightItem(level: .warn, message: "发现 \(extCount) 处非公众号外部链接（微信正文不可点击），可点下方「外链转文末脚注」。"))
        } else {
            items.append(PreflightItem(level: .ok, message: "无不可点击的外部超链接。"))
        }

        let norm = normalizeTypography(markdown)
        let needsNorm = norm != markdown.trimmingCharacters(in: .whitespacesAndNewlines)
        if needsNorm {
            items.append(PreflightItem(level: .warn, message: "检测到中英文/数字间缺空格或多余空行，可点击下方「一键规范化」。"))
        } else {
            items.append(PreflightItem(level: .ok, message: "中英文间距与空行格式整洁。"))
        }

        return (items, extCount, needsNorm)
    }

    static func convertExternalLinksToFootnotes(_ markdown: String) -> (markdown: String, count: Int) {
        let lines = markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        guard let regex = try? NSRegularExpression(pattern: #"(?<!!)\[([^\]\n]+)\]\((https?://[^)\s]+)\)"#) else {
            return (markdown, 0)
        }
        var refs: [(idx: Int, label: String, href: String)] = []
        var refMap: [String: Int] = [:]
        var inFence = false

        let transformed: [String] = lines.map { line in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                inFence.toggle()
                return line
            }
            if inFence { return line }

            let ns = line as NSString
            let matches = regex.matches(in: line, range: NSRange(location: 0, length: ns.length))
            if matches.isEmpty { return line }
            var out = ""
            var cursor = 0
            for m in matches {
                if m.range.location > cursor {
                    out += ns.substring(with: NSRange(location: cursor, length: m.range.location - cursor))
                }
                let full = ns.substring(with: m.range)
                let label = ns.substring(with: m.range(at: 1))
                let href = ns.substring(with: m.range(at: 2))
                if href.lowercased().hasPrefix("https://mp.weixin.qq.com") || href.lowercased().hasPrefix("http://mp.weixin.qq.com") {
                    out += full
                } else {
                    let idx: Int
                    if let existing = refMap[href] {
                        idx = existing
                    } else {
                        idx = refs.count + 1
                        refMap[href] = idx
                        refs.append((idx, label, href))
                    }
                    out += "\(label) [\(idx)]"
                }
                cursor = m.range.location + m.range.length
            }
            if cursor < ns.length {
                out += ns.substring(from: cursor)
            }
            return out
        }

        if refs.isEmpty { return (markdown, 0) }
        let block = "\n\n### 参考链接\n\n" + refs.map { "[\($0.idx)] \($0.label)：\($0.href)" }.joined(separator: "\n\n")
        return (transformed.joined(separator: "\n").trimmingCharacters(in: .newlines) + block, refs.count)
    }

    static func normalizeTypography(_ markdown: String) -> String {
        let lines = markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var inFence = false
        var inBlock = false
        let out: [String] = lines.map { line in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                inFence.toggle()
                return line
            }
            if inFence { return line }
            if inBlock {
                if trimmed == ":::" { inBlock = false }
                return line
            }
            if trimmed.hasPrefix(":::") {
                inBlock = true
                return line
            }
            var s = line.replacingOccurrences(of: #"[ \t]+$"#, with: "", options: .regularExpression)
            s = s.replacingOccurrences(of: #"([\u4e00-\u9fff])([A-Za-z0-9])"#, with: "$1 $2", options: .regularExpression)
            s = s.replacingOccurrences(of: #"([A-Za-z0-9])([\u4e00-\u9fff])"#, with: "$1 $2", options: .regularExpression)
            return s
        }
        return out.joined(separator: "\n")
            .replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - Cropped Cover Preview Helper (2.35:1 & 1:1)

struct CroppedCoverView: View {
    let image: NSImage
    let aspectRatio: CGFloat
    let positionPercent: Double // 0...100
    var dragPosition: Binding<Double>? = nil
    @State private var dragStartPercent: Double? = nil

    var body: some View {
        GeometryReader { geo in
            let targetW = geo.size.width
            let targetH = geo.size.height
            let imgSize = image.size
            let safeW = max(1, imgSize.width)
            let safeH = max(1, imgSize.height)
            let scale = max(targetW / safeW, targetH / safeH)
            let drawW = safeW * scale
            let drawH = safeH * scale
            let extraX = max(0, drawW - targetW)
            let extraY = max(0, drawH - targetH)
            let activeVal = dragPosition?.wrappedValue ?? positionPercent
            let frac = max(0, min(1, activeVal / 100.0))

            Image(nsImage: image)
                .resizable()
                .frame(width: drawW, height: drawH)
                .offset(x: -extraX * frac, y: -extraY * frac)
                .frame(width: targetW, height: targetH, alignment: .topLeading)
                .clipped()
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 2)
                        .onChanged { value in
                            guard let binding = dragPosition else { return }
                            if dragStartPercent == nil { dragStartPercent = binding.wrappedValue }
                            let start = dragStartPercent ?? binding.wrappedValue
                            let deltaPercent: Double
                            if extraY >= extraX && extraY > 1 {
                                deltaPercent = -Double(value.translation.height / extraY) * 100.0
                            } else if extraX > 1 {
                                deltaPercent = -Double(value.translation.width / extraX) * 100.0
                            } else {
                                deltaPercent = 0
                            }
                            binding.wrappedValue = max(0, min(100, (start + deltaPercent).rounded()))
                        }
                        .onEnded { _ in
                            dragStartPercent = nil
                        }
                )
        }
        .aspectRatio(aspectRatio, contentMode: .fit)
    }
}

// MARK: - Cover Crop Sheet (2.35:1 + 1:1)

struct CoverCropSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss

    @State private var selectedName: String = ""
    @State private var widePos: Double = 50
    @State private var squarePos: Double = 50

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("文章封面与双比例取景")
                    .font(.headline)
                Spacer()
                Button {
                    model.pickAndUploadImage(setAsCover: true) { uploadedName in
                        selectedName = uploadedName
                        widePos = 50
                        squarePos = 50
                    }
                } label: {
                    Label("从文件选择…", systemImage: "square.and.arrow.up")
                }
            }

            Divider()

            if !selectedName.isEmpty, let img = model.imageCache[selectedName] {
                HStack(alignment: .top, spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("横版封面").font(.subheadline.weight(.semibold))
                            Spacer()
                            Text("2.35 : 1").font(.caption).foregroundStyle(.secondary)
                        }
                        CroppedCoverView(image: img, aspectRatio: 2.35, positionPercent: widePos, dragPosition: $widePos)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary.opacity(0.25), lineWidth: 1))
                        Slider(value: $widePos, in: 0...100, step: 1)
                        Text("可直接拖动上方图片或滑块微调取景").font(.caption2).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)

                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("方形封面").font(.subheadline.weight(.semibold))
                            Spacer()
                            Text("1 : 1").font(.caption).foregroundStyle(.secondary)
                        }
                        CroppedCoverView(image: img, aspectRatio: 1.0, positionPercent: squarePos, dragPosition: $squarePos)
                            .frame(width: 150, height: 150)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary.opacity(0.25), lineWidth: 1))
                        Slider(value: $squarePos, in: 0...100, step: 1)
                            .frame(width: 150)
                    }
                }
            } else {
                VStack(spacing: 8) {
                    Image(systemName: "photo.on.rectangle.angled")
                        .font(.largeTitle)
                        .foregroundStyle(.secondary)
                    Text("尚未选择封面图片")
                        .font(.subheadline.weight(.medium))
                    Text("可从下方文稿图片中选择，或点击右上角从本机导入。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, minHeight: 150)
                .background(Color(nsColor: .controlBackgroundColor))
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }

            let assets = model.currentDoc.assets ?? []
            if !assets.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("文稿图片").font(.caption).foregroundStyle(.secondary)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(assets, id: \.self) { name in
                                Button {
                                    if selectedName != name {
                                        selectedName = name
                                        widePos = 50
                                        squarePos = 50
                                    }
                                } label: {
                                    ZStack(alignment: .topTrailing) {
                                        if let thumb = model.imageCache[name] {
                                            Image(nsImage: thumb)
                                                .resizable()
                                                .aspectRatio(contentMode: .fill)
                                                .frame(width: 78, height: 58)
                                                .clipped()
                                        } else {
                                            Color.secondary.opacity(0.15)
                                                .frame(width: 78, height: 58)
                                        }
                                        if selectedName == name {
                                            Image(systemName: "checkmark.circle.fill")
                                                .foregroundStyle(.white, PagesTheme.amberText)
                                                .padding(4)
                                        }
                                    }
                                    .clipShape(RoundedRectangle(cornerRadius: 6))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 6)
                                            .stroke(selectedName == name ? PagesTheme.amber : Color.clear, lineWidth: 2)
                                    )
                                }
                                .buttonStyle(.pagesHit)
                            }
                        }
                    }
                }
            }

            Divider()

            HStack {
                if !selectedName.isEmpty {
                    Button("移除封面", role: .destructive) {
                        selectedName = ""
                    }
                    .editorActionStyle()
                }
                Spacer()
                Button("取消") { dismiss() }.editorActionStyle()
                Button("完成") {
                    model.applyCover(name: selectedName, crop: selectedName.isEmpty ? nil : CoverCrop(wide: widePos, square: squarePos))
                    dismiss()
                }
                .editorActionStyle(prominent: true)
            }
        }
        .padding(20)
        .frame(width: 580)
        .onAppear {
            selectedName = model.currentDoc.cover ?? ""
            widePos = model.currentDoc.coverCrop?.wide ?? 50
            squarePos = model.currentDoc.coverCrop?.square ?? 50
        }
    }
}

// MARK: - Publish Sheet (Draft / Publish / Mobile Preview / Status)

struct PublishSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss

    @State private var wxname: String = ""

    private let stateLabels: [String: String] = [
        "local": "尚未同步",
        "draft": "已同步草稿",
        "submitted": "已提交发表",
        "published": "已发表",
        "failed": "微信处理失败",
        "unknown": "结果待核实",
        "blocked": "上一版本仍在处理",
        "retryable": "可以重新同步"
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("上传草稿到公众号").font(.headline)
                Spacer()
                Button("关闭") { dismiss() }.editorActionStyle().controlSize(.small)
            }

            Text(model.currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "未命名文章" : model.currentDoc.title)
                .font(.title3.weight(.semibold))
                .lineLimit(2)

            // Account card
            HStack(spacing: 12) {
                Circle()
                    .fill(PagesTheme.amberSoft)
                    .frame(width: 38, height: 38)
                    .overlay(
                        Text(String((model.account?.profile?.name ?? "公").prefix(1)))
                            .font(.headline)
                            .foregroundStyle(PagesTheme.amberText)
                    )
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.account?.profile?.name ?? (model.account?.configured == true ? "已绑定公众号" : "尚未绑定公众号"))
                        .font(.subheadline.weight(.semibold))
                    Text(model.account?.configured == true
                         ? "AppID 尾号 \(model.account?.appIdHint ?? "已配置")"
                         : "请先在「公众号 → 账号与绑定…」中配置 AppID 与 AppSecret")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("刷新资料", systemImage: "arrow.clockwise") {
                    Task { await model.refreshAccount(forceProfile: true) }
                }
                .controlSize(.small)
                .editorActionStyle()
                .disabled(model.account?.configured != true)
            }
            .padding(12)
            .background(Color(nsColor: .controlBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: 8))

            // Remote status box
            VStack(alignment: .leading, spacing: 4) {
                let st = model.remoteStatus?.state ?? "local"
                Text(stateLabels[st] ?? "草稿状态")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(model.remoteStatus?.message ?? "当前文稿保存在本机。上传后可到公众号草稿箱检查并发表。")
                    .font(.callout)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Color(nsColor: .controlBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: 8))

            if model.account?.configured == true,
               model.remoteStatus?.state == "unknown",
               (model.remoteStatus?.canRetryNonPublic == true || model.remoteStatus?.recovery == "confirm-nonpublic") {
                Button("已核对后台，重试同步草稿") {
                    Task { await model.syncToWechatDraft(retryNonPublic: true) }
                }
                .editorActionStyle()
                .controlSize(.small)
            }

            // Mobile Preview Disclosure
            if model.account?.configured == true {
                DisclosureGroup("发送手机微信预览") {
                    HStack(spacing: 8) {
                        TextField("输入接收预览的微信号", text: $wxname)
                            .textFieldStyle(.roundedBorder)
                        Button("发送预览") {
                            Task { await model.sendMobilePreview(towxname: wxname) }
                        }
                        .editorActionStyle()
                        .disabled(wxname.trimmingCharacters(in: .whitespaces).isEmpty || model.isSyncingDraft)
                    }
                    .padding(.top, 6)
                }
            }

            Divider()

            HStack(spacing: 8) {
                Button("查询状态", systemImage: "arrow.clockwise") {
                    Task { await model.queryRemoteStatus() }
                }
                .editorActionStyle()
                .disabled(model.account?.configured != true || model.currentDoc.id.isEmpty || model.isSyncingDraft)

                Spacer()

                Button("查看公众号草稿箱", systemImage: "arrow.up.right.square") {
                    NSWorkspace.shared.open(URL(string: "https://mp.weixin.qq.com/")!)
                }
                .editorActionStyle()
                Button("上传草稿", systemImage: "square.and.arrow.up") {
                    Task { await model.syncToWechatDraft(retryNonPublic: false) }
                }
                .editorActionStyle(prominent: true)
                .disabled(model.account?.configured != true || model.isSyncingDraft)
            }
            .controlSize(.regular)
        }
        .padding(20)
        .frame(width: 480)
        .onAppear {
            wxname = model.prefs.previewWxname ?? ""
            Task {
                await model.refreshAccount(forceProfile: false)
                if model.account?.configured == true && !model.currentDoc.id.isEmpty {
                    await model.queryRemoteStatus()
                }
            }
        }
    }
}

// MARK: - Preflight Sheet (推文排版体检)

struct PreflightSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let md = model.currentMarkdownForInspection()
        let result = PreflightEngine.runChecks(
            title: model.currentDoc.title,
            digest: model.currentDoc.digest ?? "",
            cover: model.currentDoc.cover ?? "",
            markdown: md
        )

        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("推文排版体检").font(.headline)
                Spacer()
                Button("完成") { dismiss() }
                    .editorActionStyle(prominent: true)
                    .controlSize(.small)
            }

            Divider()

            VStack(alignment: .leading, spacing: 8) {
                ForEach(result.items) { item in
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: item.level == .ok ? "checkmark.circle.fill" : item.level == .warn ? "exclamationmark.triangle.fill" : "xmark.circle.fill")
                            .foregroundStyle(item.level == .ok ? .green : item.level == .warn ? .orange : .red)
                        Text(item.message)
                            .font(.callout)
                    }
                }
            }

            Divider()

            HStack(spacing: 8) {
                Button("外链转文末脚注") {
                    model.applyExternalLinksToFootnotes()
                }
                .disabled(result.externalLinksCount == 0)

                Button("一键规范化") {
                    model.applyTypographyNormalize()
                }
                .disabled(!result.needsNormalize)

                Spacer()

                Button("导出 Markdown") {
                    dismiss()
                    Task { await model.exportMarkdownFile() }
                }
                Button("导出 HTML") {
                    dismiss()
                    Task { await model.exportHTMLFile() }
                }
            }
            .editorActionStyle()
            .controlSize(.small)
        }
        .padding(20)
        .frame(width: 520)
    }
}

// MARK: - Hyperlink Sheet

struct HyperlinkSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss

    @State private var label: String = ""
    @State private var urlText: String = "https://"

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("插入超链接").font(.headline)
            TextField("显示文字", text: $label)
                .textFieldStyle(.roundedBorder)
            TextField("链接地址（https://）", text: $urlText)
                .textFieldStyle(.roundedBorder)
            HStack {
                Spacer()
                Button("取消") { dismiss() }.editorActionStyle()
                Button("插入链接") {
                    let trimmedUrl = urlText.trimmingCharacters(in: .whitespacesAndNewlines)
                    let trimmedLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmedLabel.isEmpty, trimmedUrl.lowercased().hasPrefix("https://") else {
                        model.showToast("请输入显示文字和有效的 https:// 链接")
                        return
                    }
                    model.insertHyperlink(label: trimmedLabel, url: trimmedUrl)
                    dismiss()
                }
                .editorActionStyle(prominent: true)
            }
        }
        .padding(20)
        .frame(width: 380)
        .onAppear {
            label = model.editor.selectedText().trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }
}

// MARK: - WeChat Backend Components Guide Sheet

struct WechatToolsSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("微信后台组件").font(.headline)
                Spacer()
                Button("关闭") { dismiss() }.editorActionStyle().controlSize(.small)
            }
            Divider()
            Text("投票、问答、礼物、视频、音频、视频号和小程序卡片，需按公众号账号权限在微信公众平台后台添加。")
                .font(.callout)
            Text("建议流程：先在本应用点击「上传 → 上传草稿」，再打开微信公众平台后台的同一篇草稿补充这些原生组件。注意再次从本应用同步可能会覆盖你在微信后台做的修改。")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack {
                Spacer()
                Button("打开公众号后台", systemImage: "arrow.up.right.square") {
                    if let url = URL(string: "https://mp.weixin.qq.com/") {
                        NSWorkspace.shared.open(url)
                    }
                    dismiss()
                }
                .editorActionStyle(prominent: true)
            }
        }
        .padding(20)
        .frame(width: 440)
    }
}

// MARK: - History Diff Engine & Feishu-Style History Timeline Sheet

struct HistoryDiffLine: Identifiable, Equatable {
    enum Kind: Equatable { case unchanged, added, removed }
    let id: Int
    let kind: Kind
    let text: String
}

enum HistoryDiffEngine {
    /// Computes line-level diff from `base` (historical snapshot) to `current` (live document).
    static func diffLines(base: String, current: String) -> [HistoryDiffLine] {
        let a = base.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        let b = current.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        let m = a.count
        let n = b.count
        // Guard against huge docs causing quadratic memory; fall back to clean line pairing above 400 lines
        if m * n > 160_000 {
            var out: [HistoryDiffLine] = []
            var idx = 0
            for line in a { out.append(HistoryDiffLine(id: idx, kind: .removed, text: line)); idx += 1 }
            for line in b { out.append(HistoryDiffLine(id: idx, kind: .added, text: line)); idx += 1 }
            return out
        }

        var dp = Array(repeating: Array(repeating: 0, count: n + 1), count: m + 1)
        if m > 0 && n > 0 {
            for i in stride(from: m - 1, through: 0, by: -1) {
                for j in stride(from: n - 1, through: 0, by: -1) {
                    if a[i] == b[j] {
                        dp[i][j] = dp[i + 1][j + 1] + 1
                    } else {
                        dp[i][j] = max(dp[i + 1][j], dp[i][j + 1])
                    }
                }
            }
        }

        var result: [HistoryDiffLine] = []
        var i = 0, j = 0, id = 0
        while i < m && j < n {
            if a[i] == b[j] {
                result.append(HistoryDiffLine(id: id, kind: .unchanged, text: a[i]))
                i += 1; j += 1; id += 1
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                result.append(HistoryDiffLine(id: id, kind: .removed, text: a[i]))
                i += 1; id += 1
            } else {
                result.append(HistoryDiffLine(id: id, kind: .added, text: b[j]))
                j += 1; id += 1
            }
        }
        while i < m {
            result.append(HistoryDiffLine(id: id, kind: .removed, text: a[i]))
            i += 1; id += 1
        }
        while j < n {
            result.append(HistoryDiffLine(id: id, kind: .added, text: b[j]))
            j += 1; id += 1
        }
        return result
    }
}

struct HistoryTimelineSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss

    @State private var selectedSnapshotId: Double? = nil
    @State private var showChanges: Bool = false

    private var snapshots: [DocSnapshot] { model.currentSnapshots }

    private var selectedSnapshot: DocSnapshot? {
        if let id = selectedSnapshotId, let match = snapshots.first(where: { $0.id == id }) {
            return match
        }
        return snapshots.first
    }

    private var groupedByMonth: [(label: String, items: [DocSnapshot])] {
        let cal = Calendar.current
        let nowComps = cal.dateComponents([.year, .month], from: Date())
        var order: [String] = []
        var map: [String: [DocSnapshot]] = [:]
        for snap in snapshots {
            let d = Date(timeIntervalSince1970: snap.at / 1000.0)
            let c = cal.dateComponents([.year, .month], from: d)
            let key: String
            if c.year == nowComps.year && c.month == nowComps.month {
                key = "本月"
            } else if c.year == nowComps.year, let m = c.month {
                key = "\(m)月"
            } else if let y = c.year, let m = c.month {
                key = "\(y)年\(m)月"
            } else {
                key = "更早"
            }
            if map[key] == nil { order.append(key) }
            map[key, default: []].append(snap)
        }
        return order.map { ($0, map[$0] ?? []) }
    }

    private var authorDisplay: String {
        let a = (model.currentDoc.author ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return a.isEmpty ? "本机作者" : a
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "clock.arrow.circlepath")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(PagesTheme.amberText)
                Text("历史记录")
                    .font(.headline)
                Text("共 \(snapshots.count) 个本地版本")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
                Button("立即存当前版本") {
                    model.saveSnapshot(silent: false)
                    selectedSnapshotId = model.currentSnapshots.first?.id
                }
                .editorActionStyle()
                .controlSize(.small)
                Button("关闭") { dismiss() }
                    .editorActionStyle()
                    .controlSize(.small)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 13)
            .background(PagesTheme.sidebarSurface)

            Divider().opacity(0.6)

            if snapshots.isEmpty {
                VStack(spacing: 10) {
                    Spacer()
                    Image(systemName: "clock.badge.checkmark")
                        .font(.system(size: 32))
                        .foregroundStyle(.tertiary)
                    Text("这篇文章还没有历史版本")
                        .font(.subheadline.weight(.medium))
                    Text("按 ⌘S 保存或持续编辑时会自动留存本地版本，你也可以点右上角「立即存当前版本」。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button("保存第一个历史版本") {
                        model.saveSnapshot(silent: false)
                        selectedSnapshotId = model.currentSnapshots.first?.id
                    }
                    .editorActionStyle(prominent: true)
                    .controlSize(.small)
                    .padding(.top, 4)
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                HStack(spacing: 0) {
                    // Left: Feishu-style monthly timeline
                    VStack(spacing: 0) {
                        ScrollView {
                            LazyVStack(alignment: .leading, spacing: 0) {
                                ForEach(groupedByMonth, id: \.label) { group in
                                    Text(group.label)
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 14)
                                        .padding(.top, 12)
                                        .padding(.bottom, 6)

                                    ForEach(group.items) { snap in
                                        let isSelected = selectedSnapshot?.id == snap.id
                                        let isLatest = snapshots.first?.id == snap.id
                                        Button {
                                            selectedSnapshotId = snap.id
                                        } label: {
                                            HStack(spacing: 0) {
                                                RoundedRectangle(cornerRadius: 1.5)
                                                    .fill(isSelected ? PagesTheme.amber : Color.clear)
                                                    .frame(width: 3)
                                                    .padding(.vertical, 4)

                                                VStack(alignment: .leading, spacing: 4) {
                                                    HStack(spacing: 6) {
                                                        Text(Self.formatFullDate(snap.at))
                                                            .font(.system(size: 12.5, weight: isSelected ? .semibold : .medium))
                                                            .foregroundStyle(isSelected ? PagesTheme.amberText : .primary)
                                                        Spacer()
                                                        Text("\(snap.words) 字")
                                                            .font(.system(size: 10.5))
                                                            .foregroundStyle(.secondary)
                                                            .monospacedDigit()
                                                    }
                                                    if isLatest {
                                                        Text("最近更新")
                                                            .font(.system(size: 10.5, weight: .medium))
                                                            .foregroundStyle(PagesTheme.amberText)
                                                    }
                                                    if snap.title != model.currentDoc.title {
                                                        Text("标题：\(snap.title)")
                                                            .font(.system(size: 11))
                                                            .foregroundStyle(.secondary)
                                                            .lineLimit(1)
                                                    }
                                                    HStack(spacing: 5) {
                                                        Circle()
                                                            .fill(PagesTheme.amber.opacity(0.85))
                                                            .frame(width: 5.5, height: 5.5)
                                                        Text(authorDisplay)
                                                            .font(.system(size: 11))
                                                            .foregroundStyle(.secondary)
                                                    }
                                                }
                                                .padding(.horizontal, 11)
                                                .padding(.vertical, 9)
                                            }
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                            .background(isSelected ? PagesTheme.amberSoft : Color.clear)
                                            .contentShape(Rectangle())
                                        }
                                        .buttonStyle(.pagesHit)
                                        Divider().opacity(0.35).padding(.leading, 14)
                                    }
                                }
                            }
                            .padding(.bottom, 12)
                        }

                        Divider().opacity(0.6)

                        HStack {
                            Text("显示更改")
                                .font(.system(size: 12, weight: .medium))
                            Spacer()
                            Toggle("", isOn: $showChanges)
                                .labelsHidden()
                                .toggleStyle(.switch)
                                .tint(PagesTheme.amber)
                                .controlSize(.small)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(PagesTheme.sidebarSurface)
                    }
                    .frame(width: 248)
                    .background(PagesTheme.sidebarSurface)

                    Divider().opacity(0.6)

                    // Right: Content preview / diff view
                    if let snap = selectedSnapshot {
                        VStack(spacing: 0) {
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(snap.title.isEmpty ? "未命名文章" : snap.title)
                                        .font(.system(size: 14, weight: .semibold))
                                        .lineLimit(1)
                                    Text("保存于 \(Self.formatFullDate(snap.at)) · \(snap.words) 字" + (showChanges ? " · 与当前编辑稿对比" : ""))
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("另存为新稿") {
                                    Task {
                                        await model.saveSnapshotAsNewArticle(snap)
                                        dismiss()
                                    }
                                }
                                .editorActionStyle()
                                .controlSize(.small)

                                Button("恢复此版本") {
                                    model.restoreSnapshotDirect(snap)
                                    dismiss()
                                }
                                .editorActionStyle(prominent: true)
                                .controlSize(.small)
                            }
                            .padding(.horizontal, 18)
                            .padding(.vertical, 12)
                            .background(Color(nsColor: .controlBackgroundColor).opacity(0.5))

                            Divider().opacity(0.5)

                            ScrollView {
                                if showChanges {
                                    let diffs = HistoryDiffEngine.diffLines(
                                        base: snap.markdown,
                                        current: model.currentMarkdownForInspection()
                                    )
                                    LazyVStack(alignment: .leading, spacing: 2) {
                                        ForEach(diffs) { line in
                                            HStack(alignment: .top, spacing: 8) {
                                                Text(line.kind == .added ? "+" : line.kind == .removed ? "−" : " ")
                                                    .font(.system(size: 12, weight: .semibold, design: .monospaced))
                                                    .foregroundStyle(line.kind == .added ? .green : line.kind == .removed ? .red : .secondary)
                                                    .frame(width: 12, alignment: .center)
                                                Text(line.text.isEmpty ? " " : line.text)
                                                    .font(.system(size: 13))
                                                    .foregroundStyle(line.kind == .removed ? .secondary : .primary)
                                                    .strikethrough(line.kind == .removed)
                                                    .frame(maxWidth: .infinity, alignment: .leading)
                                                    .textSelection(.enabled)
                                            }
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 3)
                                            .background(
                                                RoundedRectangle(cornerRadius: 4)
                                                    .fill(line.kind == .added
                                                          ? Color.green.opacity(0.12)
                                                          : line.kind == .removed ? Color.red.opacity(0.11) : Color.clear)
                                            )
                                        }
                                    }
                                    .padding(16)
                                } else {
                                    Text(snap.markdown.isEmpty ? "（该版本正文为空）" : snap.markdown)
                                        .font(.system(size: 13.5))
                                        .lineSpacing(5)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .textSelection(.enabled)
                                        .padding(18)
                                }
                            }
                            .background(Color(nsColor: .textBackgroundColor))
                        }
                    }
                }
            }
        }
        .frame(width: 820, height: 560)
        .onAppear {
            if selectedSnapshotId == nil {
                selectedSnapshotId = snapshots.first?.id
            }
        }
    }

    private static func formatFullDate(_ ms: Double) -> String {
        let d = Date(timeIntervalSince1970: ms / 1000.0)
        let f = DateFormatter()
        f.dateFormat = "M月d日 HH:mm"
        return f.string(from: d)
    }
}
