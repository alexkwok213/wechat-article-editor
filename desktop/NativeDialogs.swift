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
        .background(PagesTheme.sidebarSurface)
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

// MARK: - Starter Blueprint Gallery Sheet (新建起稿骨架画廊)

struct StarterBlueprintSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss
    @State private var previewTemplate: ArticleTemplate?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("从文章骨架起稿")
                        .font(.system(size: 15, weight: .bold))
                    Text("按内容体裁一键生成开篇结构，排版风格可随时在右侧「刊物风格」切换")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("新建空白稿") {
                    dismiss()
                    Task { await model.createNewArticle() }
                }
                .editorActionStyle()
                .controlSize(.small)
                Button("关闭") { dismiss() }
                    .editorActionStyle()
                    .controlSize(.small)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)

            Divider().opacity(0.5)

            ScrollView {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    ForEach(model.catalog?.articleTemplates ?? []) { template in
                        Button {
                            previewTemplate = template
                        } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(template.name)
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Image(systemName: "arrow.up.right")
                                        .font(.system(size: 10, weight: .semibold))
                                        .foregroundStyle(.tertiary)
                                }
                                Text(template.description)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.leading)
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 10).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(PagesTheme.hairline, lineWidth: 0.75))
                        }
                        .buttonStyle(.pagesHit)
                    }
                }
                .padding(18)
            }
        }
        .frame(width: 600, height: 470)
        .background(PagesTheme.sidebarSurface)
        .sheet(item: $previewTemplate) { template in
            ArticleTemplateSheet(model: model, template: template)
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
            items.append(PreflightItem(level: .ok, message: "原稿 \(chars) 字符，上传时另计排版和图片链接。"))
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

        // Mobile reading rhythm check: detect dense text walls (>150 chars in a single paragraph)
        let longParagraphs = markdown
            .replacingOccurrences(of: "\r\n", with: "\n")
            .components(separatedBy: "\n\n")
            .filter { block in
                let t = block.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !t.isEmpty, !t.hasPrefix("```"), !t.hasPrefix(":::"), !t.hasPrefix("|"), !t.hasPrefix("#") else { return false }
                return t.count > 150
            }
        if !longParagraphs.isEmpty {
            items.append(PreflightItem(level: .warn, message: "发现 \(longParagraphs.count) 段超过 150 字的长段落（手机屏超过 5 行易产生阅读疲劳），建议拆分短段。"))
        } else {
            items.append(PreflightItem(level: .ok, message: "手机端段落呼吸感良好，无大段文字墙。"))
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
            // Keep Markdown destinations intact, including filenames with spaces or nested parentheses.
            if line.contains("](") { return line }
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
                .editorActionStyle()
                .controlSize(.small)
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
                .background(RoundedRectangle(cornerRadius: 10).fill(PagesTheme.cardFill))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(PagesTheme.hairline, lineWidth: 0.75))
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
        .background(PagesTheme.sidebarSurface)
        .onAppear {
            selectedName = model.currentDoc.cover ?? ""
            widePos = model.currentDoc.coverCrop?.wide ?? 50
            squarePos = model.currentDoc.coverCrop?.square ?? 50
        }
    }
}

// MARK: - The Press Room (Immersive Publish Sheet: Feed & 1:1 Preview + Preflight + Sync)

struct PublishSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss

    @State private var wxname: String = ""
    @State private var previewDarkWechat: Bool = false

    private let stateLabels: [String: String] = [
        "local": "本机草稿",
        "draft": "已同步草稿箱",
        "submitted": "已提交发表",
        "published": "已发表",
        "failed": "微信处理失败",
        "unknown": "结果待核实",
        "blocked": "上一版本处理中",
        "retryable": "可重新同步"
    ]

    private var displayTitle: String {
        let t = model.currentDoc.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? "未命名文章" : t
    }

    private var displayDigest: String {
        let d = (model.currentDoc.digest ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !d.isEmpty { return d }
        let plain = model.currentMarkdownForInspection()
            .replacingOccurrences(of: #"[#>*`\-\[\]\(\)]"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return plain.isEmpty ? "微信将自动截取正文前段作为摘要展示…" : String(plain.prefix(56))
    }

    var body: some View {
        let md = model.currentMarkdownForInspection()
        let preflight = PreflightEngine.runChecks(
            title: model.currentDoc.title,
            digest: model.currentDoc.digest ?? "",
            cover: model.currentDoc.cover ?? "",
            markdown: md
        )
        let accountName = model.account?.profile?.name ?? (model.account?.configured == true ? "我的公众号" : "未绑定公众号")
        let wxBg = previewDarkWechat ? Color(red: 0.08, green: 0.08, blue: 0.09) : Color(red: 0.93, green: 0.93, blue: 0.93)
        let wxCard = previewDarkWechat ? Color(red: 0.14, green: 0.14, blue: 0.15) : Color.white
        let wxInk = previewDarkWechat ? Color.white.opacity(0.92) : Color(red: 0.10, green: 0.10, blue: 0.10)
        let wxSub = previewDarkWechat ? Color.white.opacity(0.55) : Color.black.opacity(0.48)

        VStack(spacing: 0) {
            // Top Press Room Bar
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Text("发行台")
                            .font(.system(size: 16, weight: .bold))
                        Text(stateLabels[model.remoteStatus?.state ?? "local"] ?? "本机草稿")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(PagesTheme.amberText)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 2.5)
                            .background(Capsule().fill(PagesTheme.amberSoft))
                    }
                    Text(displayTitle)
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        previewDarkWechat.toggle()
                    }
                } label: {
                    Label(previewDarkWechat ? "深色微信" : "浅色微信", systemImage: previewDarkWechat ? "moon.fill" : "sun.max")
                }
                .editorActionStyle()
                .controlSize(.small)

                Button("关闭") { dismiss() }
                    .editorActionStyle()
                    .controlSize(.small)
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 14)
            .background(PagesTheme.sidebarSurface)

            Divider().opacity(0.5)

            // Main Two-Column Press Room Stage
            HStack(spacing: 0) {
                // LEFT: Live WeChat Ecosystem Preview Stage (2.35:1 Feed + 1:1 Share Card)
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        HStack {
                            Text("微信真实信息流预览")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Button("更换 / 精裁封面", systemImage: "crop") {
                                dismiss()
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                                    model.showCoverSheet = true
                                }
                            }
                            .editorActionStyle()
                            .controlSize(.small)
                        }

                        // 1. Subscription Feed Card (2.35:1)
                        VStack(alignment: .leading, spacing: 0) {
                            HStack(spacing: 6) {
                                Circle()
                                    .fill(PagesTheme.amber)
                                    .frame(width: 18, height: 18)
                                    .overlay(Text(String(accountName.prefix(1))).font(.system(size: 9.5, weight: .bold)).foregroundStyle(.white))
                                Text(accountName)
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(wxInk)
                                Spacer()
                                Text("刚刚")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(wxSub)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)

                            if let cover = model.currentDoc.cover, !cover.isEmpty, let img = model.imageCache[cover] {
                                ZStack(alignment: .bottomLeading) {
                                    CroppedCoverView(
                                        image: img,
                                        aspectRatio: 2.35,
                                        positionPercent: model.currentDoc.coverCrop?.wide ?? 50
                                    )
                                    LinearGradient(colors: [.clear, .black.opacity(0.62)], startPoint: .center, endPoint: .bottom)
                                    Text(displayTitle)
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(.white)
                                        .lineLimit(2)
                                        .padding(12)
                                }
                            } else {
                                Button {
                                    dismiss()
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                                        model.showCoverSheet = true
                                    }
                                } label: {
                                    VStack(spacing: 6) {
                                        Image(systemName: "photo.badge.plus")
                                            .font(.title3)
                                            .foregroundStyle(wxSub)
                                        Text("尚未设置 2.35:1 封面，点击选择")
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(wxSub)
                                    }
                                    .frame(maxWidth: .infinity)
                                    .aspectRatio(2.35, contentMode: .fit)
                                    .background(wxBg.opacity(0.6))
                                }
                                .buttonStyle(.pagesHit)
                            }
                        }
                        .background(wxCard)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .shadow(color: .black.opacity(previewDarkWechat ? 0.35 : 0.08), radius: 10, y: 4)

                        // 2. Chat / Moments Share Card (1:1 Center Crop)
                        VStack(alignment: .leading, spacing: 6) {
                            Text("微信转发 / 朋友圈 1:1 卡片")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(.secondary)

                            VStack(alignment: .leading, spacing: 8) {
                                Text(displayTitle)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(wxInk)
                                    .lineLimit(2)
                                HStack(alignment: .top, spacing: 10) {
                                    Text(displayDigest)
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(wxSub)
                                        .lineLimit(3)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                    if let cover = model.currentDoc.cover, !cover.isEmpty, let img = model.imageCache[cover] {
                                        CroppedCoverView(
                                            image: img,
                                            aspectRatio: 1.0,
                                            positionPercent: model.currentDoc.coverCrop?.square ?? 50
                                        )
                                        .frame(width: 54, height: 54)
                                        .clipShape(RoundedRectangle(cornerRadius: 4))
                                    } else {
                                        RoundedRectangle(cornerRadius: 4)
                                            .fill(wxBg)
                                            .frame(width: 54, height: 54)
                                            .overlay(Image(systemName: "photo").foregroundStyle(wxSub))
                                    }
                                }
                                Divider().opacity(0.3)
                                HStack(spacing: 5) {
                                    Image(systemName: "newspaper")
                                        .font(.system(size: 9.5))
                                        .foregroundStyle(wxSub)
                                    Text(accountName)
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(wxSub)
                                }
                            }
                            .padding(12)
                            .background(wxCard)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .shadow(color: .black.opacity(previewDarkWechat ? 0.3 : 0.06), radius: 8, y: 3)
                        }
                    }
                    .padding(20)
                }
                .frame(width: 440)
                .background(wxBg.opacity(previewDarkWechat ? 1.0 : 0.55))

                Divider().opacity(0.5)

                // RIGHT: Editorial Preflight + Account + Sync Control
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        // Editorial Preflight Checklist
                        VStack(alignment: .leading, spacing: 9) {
                            HStack {
                                Text("总编出版前检视")
                                    .font(.system(size: 12.5, weight: .semibold))
                                Spacer()
                                let warnCount = preflight.items.filter { $0.level != .ok }.count
                                Text(warnCount == 0 ? "全部通过" : "\(warnCount) 项可优化")
                                    .font(.system(size: 10.5, weight: .medium))
                                    .foregroundStyle(warnCount == 0 ? PagesTheme.amberText : .orange)
                            }

                            VStack(alignment: .leading, spacing: 7) {
                                ForEach(preflight.items) { item in
                                    HStack(alignment: .top, spacing: 7) {
                                        Image(systemName: item.level == .ok ? "checkmark.circle.fill" : item.level == .warn ? "exclamationmark.triangle.fill" : "xmark.circle.fill")
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(item.level == .ok ? PagesTheme.amber : item.level == .warn ? .orange : .red)
                                            .padding(.top, 1.5)
                                        Text(item.message)
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(item.level == .ok ? .secondary : .primary)
                                    }
                                }
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 10).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(PagesTheme.hairline, lineWidth: 0.75))

                            if preflight.externalLinksCount > 0 || preflight.needsNormalize {
                                HStack(spacing: 8) {
                                    if preflight.externalLinksCount > 0 {
                                        Button("外链转文末脚注") { model.applyExternalLinksToFootnotes() }
                                            .editorActionStyle()
                                            .controlSize(.small)
                                    }
                                    if preflight.needsNormalize {
                                        Button("一键规范化空格") { model.applyTypographyNormalize() }
                                            .editorActionStyle()
                                            .controlSize(.small)
                                    }
                                }
                            }
                        }

                        // Account & Remote Sync Status
                        VStack(alignment: .leading, spacing: 8) {
                            Text("目标公众号")
                                .font(.system(size: 12.5, weight: .semibold))

                            HStack(spacing: 10) {
                                Circle()
                                    .fill(PagesTheme.amberSoft)
                                    .frame(width: 34, height: 34)
                                    .overlay(
                                        Text(String(accountName.prefix(1)))
                                            .font(.system(size: 14, weight: .semibold))
                                            .foregroundStyle(PagesTheme.amberText)
                                    )
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(accountName)
                                        .font(.system(size: 12.5, weight: .semibold))
                                    Text(model.account?.configured == true
                                         ? "AppID 尾号 \(model.account?.appIdHint ?? "已配置")"
                                         : "请在菜单「公众号 → 账号与绑定…」配置")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("刷新", systemImage: "arrow.clockwise") {
                                    Task { await model.refreshAccount(forceProfile: true) }
                                }
                                .editorActionStyle()
                                .controlSize(.small)
                                .disabled(model.account?.configured != true)
                            }
                            .padding(11)
                            .background(RoundedRectangle(cornerRadius: 10).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(PagesTheme.hairline, lineWidth: 0.75))

                            HStack {
                                Text(WechatRoute.load().label).font(.caption).foregroundStyle(.secondary)
                                Spacer()
                                Button("连接方式与 IP 白名单…") {
                                    dismiss()
                                    model.onAccountSettings?()
                                }.buttonStyle(.link).controlSize(.small).disabled(model.isSyncingDraft)
                            }
                            if let msg = model.remoteStatus?.message, !msg.isEmpty {
                                Text(msg)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 4)
                            }

                            if model.account?.configured == true,
                               model.remoteStatus?.state == "unknown",
                               (model.remoteStatus?.canRetryNonPublic == true || model.remoteStatus?.recovery == "confirm-nonpublic") {
                                Button("已核对后台，重试同步草稿") {
                                    Task { await model.syncToWechatDraft(retryNonPublic: true) }
                                }
                                .editorActionStyle()
                                .controlSize(.small)
                            }
                        }

                        if model.account?.configured == true {
                            DisclosureGroup("发送手机微信预览") {
                                HStack(spacing: 8) {
                                    TextField("输入接收预览的微信号", text: $wxname)
                                        .textFieldStyle(.roundedBorder)
                                    Button("发送") {
                                        Task { await model.sendMobilePreview(towxname: wxname) }
                                    }
                                    .editorActionStyle()
                                    .disabled(wxname.trimmingCharacters(in: .whitespaces).isEmpty || model.isSyncingDraft)
                                }
                                .padding(.top, 6)
                            }
                            .font(.system(size: 12, weight: .medium))
                        }
                    }
                    .padding(20)
                }
                .frame(maxWidth: .infinity)
                .background(PagesTheme.sidebarSurface)
            }

            Divider().opacity(0.5)

            if model.remoteStatus?.state == "failed", let reason = model.remoteStatus?.message {
                Text(reason).font(.callout).foregroundStyle(.red).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 22).padding(.top, 8)
            }
            // Bottom Press Room Action Bar
            HStack(spacing: 10) {
                Button("复制微信富文本", systemImage: "doc.on.doc") {
                    Task { await model.copyWechatRichHTML() }
                }
                .editorActionStyle()

                Button("查看公众号后台", systemImage: "arrow.up.right.square") {
                    NSWorkspace.shared.open(URL(string: "https://mp.weixin.qq.com/")!)
                }
                .editorActionStyle()

                Spacer()

                Button("查询状态", systemImage: "arrow.clockwise") {
                    Task { await model.queryRemoteStatus() }
                }
                .editorActionStyle()
                .disabled(model.account?.configured != true || model.currentDoc.id.isEmpty || model.isSyncingDraft)

                Button(model.isSyncingDraft ? "正在同步…" : "同步到微信草稿箱", systemImage: "paperplane.fill") {
                    Task { await model.syncToWechatDraft(retryNonPublic: false) }
                }
                .editorActionStyle(prominent: true)
                .disabled(model.account?.configured != true || model.isSyncingDraft)
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 14)
            .background(PagesTheme.sidebarSurface)
        }
        .frame(width: 860, height: 590)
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

// MARK: - AI Editorial Co-Pilot Sheet (⌘J)

struct AICopilotSheet: View {
    @ObservedObject var model: WorkspaceModel
    @Environment(\.dismiss) private var dismiss
    @State private var customPrompt: String = ""

    private struct QuickRecipe: Identifiable {
        let id: String
        let icon: String
        let title: String
        let subtitle: String
        let prompt: String
    }

    private let recipes: [QuickRecipe] = [
        QuickRecipe(
            id: "title-hook",
            icon: "wand.and.stars",
            title: "打磨爆款标题与开场导语",
            subtitle: "说人话、去翻译腔，生成 5 个高点击备选标题并优化首屏钩子",
            prompt: "请阅读这篇文稿，帮我打磨 5 个更自然、说人话、有点击欲的公众号备选标题（如果是开源项目请自然带出开源属性与星标亮点），并把文章前两段改写成手机首屏一眼抓人的强钩子开场，直接更新文稿。"
        ),
        QuickRecipe(
            id: "mobile-rhythm",
            icon: "iphone",
            title: "精修手机阅读节奏",
            subtitle: "拆解超长文字墙、提炼核心金句、用合适的排版组件增强层次感",
            prompt: "请按微信公众号手机端阅读体验精修这篇文稿：把超过 4 行的长段落拆成呼吸感短段，提炼每节最核心的一句话做重点突出，并用合适的卡片或对比组件替换枯燥的大段罗列，保持我的原有口吻。"
        ),
        QuickRecipe(
            id: "opensource-polish",
            icon: "chevron.left.forwardslash.chevron.right",
            title: "开源 / 工具实测结构化增强",
            subtitle: "补齐核心亮点对照、上手步骤卡与适用人群提示",
            prompt: "请帮我优化这篇技术/工具实测文章的结构：开头用简洁卡片说明适合谁、解决什么痛点；核心能力用对比或指标组件呈现；安装和使用步骤清晰分步，整体语言直爽易懂不堆术语。"
        ),
        QuickRecipe(
            id: "image-cards",
            icon: "rectangle.stack",
            title: "一稿多端：衍生贴图版 / 小红书卡片",
            subtitle: "提炼 6–8 页高信息密度、视觉不重复的图文卡片脚本",
            prompt: "请基于这篇公众号长文的核心观点，帮我衍生一份 6 到 8 页的公众号贴图版 / 小红书图文卡片分镜脚本：每页一个核心结论、金句与视觉版式建议，确保每页信息不重复且节奏紧凑（先输出给我确认，不要覆盖原长文）。"
        ),
        QuickRecipe(
            id: "short-video",
            icon: "video",
            title: "一稿多端：衍生 60 秒抖音 / 视频号口播稿",
            subtitle: "保留前 3 秒黄金钩子与核心反差，转为自然口语提词脚本",
            prompt: "请把这篇公众号长文改编成一条 60 秒左右的抖音 / 视频号口播脚本：前 3 秒给出强反差钩子，中段只留最硬核的 2 个演示亮点，结尾自然引导互动，语言像面对面聊天一样自然（输出脚本给我，不要覆盖原长文）。"
        )
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "sparkles")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(PagesTheme.amberText)
                VStack(alignment: .leading, spacing: 1.5) {
                    Text("AI 副总编")
                        .font(.system(size: 15, weight: .bold))
                    Text(WorkspaceModel.codexApplication != nil ? "将携带当前文稿引用直连本机 Codex" : "将生成当前文稿引用与总编指令并复制到剪贴板")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("关闭") { dismiss() }
                    .editorActionStyle()
                    .controlSize(.small)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .background(PagesTheme.sidebarSurface)

            Divider().opacity(0.5)

            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 8) {
                    TextField("输入你的修改要求（例如：把第二部分改得更犀利、加一张对比卡）…", text: $customPrompt)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13))
                        .onSubmit { submit(customPrompt) }
                    Button("发送") { submit(customPrompt) }
                        .editorActionStyle(prominent: true)
                        .controlSize(.small)
                        .disabled(customPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(RoundedRectangle(cornerRadius: 10).fill(PagesTheme.cardFill))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(PagesTheme.hairline, lineWidth: 0.9))

                Text("高频总编指令 · 一稿多端")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary)

                VStack(spacing: 7) {
                    ForEach(recipes) { recipe in
                        Button {
                            submit(recipe.prompt)
                        } label: {
                            HStack(spacing: 11) {
                                Image(systemName: recipe.icon)
                                    .font(.system(size: 13.5, weight: .medium))
                                    .foregroundStyle(PagesTheme.amberText)
                                    .frame(width: 28, height: 28)
                                    .background(RoundedRectangle(cornerRadius: 7).fill(PagesTheme.amberSoft))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(recipe.title)
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundStyle(.primary)
                                    Text(recipe.subtitle)
                                        .font(.system(size: 11))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                Spacer()
                                Image(systemName: "arrow.up.right")
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(.tertiary)
                            }
                            .padding(.horizontal, 11)
                            .padding(.vertical, 9)
                            .background(RoundedRectangle(cornerRadius: 9).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 9).stroke(PagesTheme.hairline, lineWidth: 0.7))
                        }
                        .buttonStyle(.pagesHit)
                    }
                }
            }
            .padding(20)
            .background(PagesTheme.sidebarSurface)
        }
        .frame(width: 560)
    }

    private func submit(_ instruction: String) {
        let cleaned = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return }
        dismiss()
        Task { await model.runAICopilot(instruction: cleaned) }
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
                            .foregroundStyle(item.level == .ok ? PagesTheme.amber : item.level == .warn ? .orange : .red)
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
        .background(PagesTheme.sidebarSurface)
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
        .background(PagesTheme.sidebarSurface)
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
        .background(PagesTheme.sidebarSurface)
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
