import AppKit

enum WechatBlockKind: String, CaseIterable, Identifiable {
    case paragraph = "正文"
    case h1 = "一级标题"
    case h2 = "二级标题"
    case h3 = "三级标题"
    case quote = "引用块"
    case orderedList = "分级编号"
    case bulletList = "项目符号"

    var id: String { rawValue }
}

enum WechatFontId: String, CaseIterable, Identifiable {
    case sans = "sans"
    case pingfang = "pingfang"
    case serif = "serif"
    case fangsong = "fangsong"
    case kai = "kai"
    case yuan = "yuan"
    case heiti = "heiti"
    case georgia = "georgia"
    case helvetica = "helvetica"
    case mono = "mono"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .sans: return "系统黑体"
        case .pingfang: return "苹方无衬线"
        case .serif: return "中文宋体"
        case .fangsong: return "仿宋书卷"
        case .kai: return "中文楷体"
        case .yuan: return "圆润幼圆"
        case .heiti: return "粗黑醒目"
        case .georgia: return "英文衬线 Georgia"
        case .helvetica: return "经典现代 Helvetica"
        case .mono: return "技术等宽"
        }
    }

    func nsFont(size: CGFloat, bold: Bool = false, italic: Bool = false) -> NSFont {
        let candidates: [String]
        switch self {
        case .sans, .pingfang:
            candidates = bold ? ["PingFangSC-Semibold", "PingFangSC-Medium", "PingFangSC-Regular"] : ["PingFangSC-Regular"]
        case .serif:
            candidates = bold ? ["STSongti-SC-Bold", "SongtiSC-Bold", "STSongti-SC-Regular"] : ["STSongti-SC-Regular", "SongtiSC-Regular", "STSong"]
        case .fangsong:
            candidates = ["STFangsong", "FangSong", "STSongti-SC-Regular"]
        case .kai:
            candidates = bold ? ["STKaitiSC-Bold", "KaitiSC-Bold", "STKaiti"] : ["STKaitiSC-Regular", "KaitiSC-Regular", "STKaiti"]
        case .yuan:
            candidates = bold ? ["STYuanti-SC-Bold", "YuantiSC-Bold", "HiraMaruProN-W4"] : ["STYuanti-SC-Regular", "YuantiSC-Regular", "HiraMaruProN-W4"]
        case .heiti:
            candidates = bold ? ["STHeitiSC-Medium", "HeitiSC-Medium"] : ["STHeitiSC-Light", "HeitiSC-Light"]
        case .georgia:
            candidates = bold ? ["Georgia-Bold", "Georgia"] : ["Georgia"]
        case .helvetica:
            candidates = bold ? ["HelveticaNeue-Bold", "HelveticaNeue"] : ["HelveticaNeue"]
        case .mono:
            candidates = ["Menlo-Regular", "SFMono-Regular", "Monaco"]
        }
        var font = candidates.lazy.compactMap { NSFont(name: $0, size: size) }.first
            ?? NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular)
        if bold {
            font = NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask)
        }
        if italic {
            font = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask)
        }
        return font
    }

    static func detect(from font: NSFont) -> WechatFontId {
        let name = font.fontName.lowercased()
        if name.contains("song") && !name.contains("fangsong") { return .serif }
        if name.contains("kai") { return .kai }
        if name.contains("fangsong") { return .fangsong }
        if name.contains("yuanti") { return .yuan }
        if name.contains("heiti") { return .heiti }
        if name.contains("georgia") { return .georgia }
        if name.contains("helvetica") { return .helvetica }
        if name.contains("menlo") || name.contains("mono") { return .mono }
        return .pingfang
    }
}

enum WechatThemePreset: String, CaseIterable, Identifiable {
    case html, kazike
    case garden = "garden"
    case editorial = "editorial"
    case brief = "brief"
    case tech = "tech"
    case amber = "amber"
    case ink = "ink"
    case violet = "violet"
    case coral = "coral"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .html: return "同目录 HTML"
        case .kazike: return "卡兹克短句标红版"
        case .garden: return "青绿手记"
        case .editorial: return "人文杂志"
        case .brief: return "研究简报"
        case .tech: return "极客蓝黑"
        case .amber: return "暖橙周刊"
        case .ink: return "水墨书卷"
        case .violet: return "暮紫轻奢"
        case .coral: return "珊瑚种草"
        }
    }

    var subtitle: String {
        switch self {
        case .html: return "跟随原稿旁的 HTML 排版"
        case .kazike: return "红色重点 · 深蓝表头"
        case .garden: return "左竖线标题 · 浅绿引文"
        case .editorial: return "底部细线标题 · 暖白引文"
        case .brief: return "顶部粗线色块 · 章节分明"
        case .tech: return "圆角左标底块 · 科技解析"
        case .amber: return "琥珀底粗线 · 暖调周刊"
        case .ink: return "上下双细线 · 素雅书卷"
        case .violet: return "紫韵左标底块 · 轻奢设计"
        case .coral: return "浅粉顶圆角 · 珊瑚底边"
        }
    }

    var h2HasLeftPadding: Bool {
        switch self {
        case .html, .kazike, .garden, .brief, .tech, .violet, .coral: return true
        case .editorial, .amber, .ink: return false
        }
    }

    var accentColor: NSColor {
        let light: NSColor
        let dark: NSColor
        switch self {
        case .html, .kazike:
            light = NSColor(wxHex: "#c62828")!; dark = NSColor(wxHex: "#ff8080")!
        case .garden:
            light = NSColor(wxHex: "#216153")!; dark = NSColor(wxHex: "#4fb39d")!
        case .editorial:
            light = NSColor(wxHex: "#843c45")!; dark = NSColor(wxHex: "#df7d88")!
        case .brief:
            light = NSColor(wxHex: "#214975")!; dark = NSColor(wxHex: "#69a6e8")!
        case .tech:
            light = NSColor(wxHex: "#0066cc")!; dark = NSColor(wxHex: "#5aa7ff")!
        case .amber:
            light = NSColor(wxHex: "#c96c00")!; dark = NSColor(wxHex: "#f5a642")!
        case .ink:
            light = NSColor(wxHex: "#2c2c2e")!; dark = NSColor(wxHex: "#d6d6dc")!
        case .violet:
            light = NSColor(wxHex: "#6941c6")!; dark = NSColor(wxHex: "#a78bfa")!
        case .coral:
            light = NSColor(wxHex: "#d9485f")!; dark = NSColor(wxHex: "#f47a8e")!
        }
        return NSColor.wxDynamic(light: light, dark: dark)
    }

    var inkColor: NSColor {
        let light: NSColor
        switch self {
        case .html, .kazike: light = NSColor(wxHex: "#2b2b2b")!
        case .garden: light = NSColor(wxHex: "#293d37")!
        case .editorial: light = NSColor(wxHex: "#332c2d")!
        case .brief: light = NSColor(wxHex: "#243549")!
        case .tech: light = NSColor(wxHex: "#1d2433")!
        case .amber: light = NSColor(wxHex: "#352b20")!
        case .ink: light = NSColor(wxHex: "#222224")!
        case .violet: light = NSColor(wxHex: "#2c243b")!
        case .coral: light = NSColor(wxHex: "#382529")!
        }
        let dark = NSColor(srgbRed: 0.90, green: 0.91, blue: 0.92, alpha: 1.0)
        return NSColor.wxDynamic(light: light, dark: dark)
    }

    var tintColor: NSColor {
        let light: NSColor
        let dark: NSColor
        switch self {
        case .html, .kazike:
            light = NSColor(wxHex: "#fff5f5")!; dark = NSColor(wxHex: "#382529")!
        case .garden:
            light = NSColor(wxHex: "#edf5ee")!; dark = NSColor(srgbRed: 0.14, green: 0.21, blue: 0.19, alpha: 1.0)
        case .editorial:
            light = NSColor(wxHex: "#faf1ed")!; dark = NSColor(srgbRed: 0.22, green: 0.16, blue: 0.17, alpha: 1.0)
        case .brief:
            light = NSColor(wxHex: "#edf3f9")!; dark = NSColor(srgbRed: 0.14, green: 0.18, blue: 0.23, alpha: 1.0)
        case .tech:
            light = NSColor(wxHex: "#eef4ff")!; dark = NSColor(srgbRed: 0.13, green: 0.17, blue: 0.24, alpha: 1.0)
        case .amber:
            light = NSColor(wxHex: "#fff6e8")!; dark = NSColor(srgbRed: 0.23, green: 0.19, blue: 0.13, alpha: 1.0)
        case .ink:
            light = NSColor(wxHex: "#f3f3f5")!; dark = NSColor(srgbRed: 0.18, green: 0.18, blue: 0.20, alpha: 1.0)
        case .violet:
            light = NSColor(wxHex: "#f4f0ff")!; dark = NSColor(srgbRed: 0.19, green: 0.16, blue: 0.25, alpha: 1.0)
        case .coral:
            light = NSColor(wxHex: "#fff0f2")!; dark = NSColor(srgbRed: 0.23, green: 0.15, blue: 0.17, alpha: 1.0)
        }
        return NSColor.wxDynamic(light: light, dark: dark)
    }
}

enum WechatLayoutPreset: String, CaseIterable, Identifiable {
    case standard = "standard"
    case airy = "airy"
    case compact = "compact"
    case magazine = "magazine"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .standard: return "日常阅读"
        case .airy: return "疏朗长读"
        case .compact: return "紧凑速览"
        case .magazine: return "杂志精读"
        }
    }

    var bodySize: CGFloat {
        switch self {
        case .standard: return 16
        case .airy: return 17
        case .compact: return 15
        case .magazine: return 16
        }
    }

    var lineSpacingPt: CGFloat {
        switch self {
        case .standard: return 10
        case .airy: return 13
        case .compact: return 7
        case .magazine: return 12
        }
    }

    var paragraphSpacingPt: CGFloat {
        switch self {
        case .standard: return 14
        case .airy: return 20
        case .compact: return 10
        case .magazine: return 18
        }
    }

    var letterSpacingPt: CGFloat {
        switch self {
        case .standard: return 0.3
        case .airy: return 0.7
        case .compact: return 0
        case .magazine: return 0.9
        }
    }

    var horizontalInsetPt: CGFloat {
        switch self {
        case .standard: return 48
        case .airy: return 54
        case .compact: return 42
        case .magazine: return 56
        }
    }

    /// Exact CSS letter-spacing value from lib/article.mjs layouts
    var defaultLetterSpacingLabel: String {
        switch self {
        case .standard: return "0.02em"
        case .airy: return "0.045em"
        case .compact: return "0"
        case .magazine: return "0.06em"
        }
    }

    /// Exact CSS horizontal padding value from lib/article.mjs layouts
    var defaultSidePaddingLabel: String {
        switch self {
        case .standard: return "0px"
        case .airy: return "10px"
        case .compact: return "0px"
        case .magazine: return "12px"
        }
    }
}

struct WechatRenderTheme: Equatable {
    var templateId: WechatThemePreset
    var accent: NSColor
    var ink: NSColor
    var tint: NSColor
    var bodyFont: WechatFontId
    var bodySize: CGFloat
    var lineSpacing: CGFloat
    var paragraphSpacing: CGFloat
    var letterSpacingPt: CGFloat
    var firstLineIndent: CGFloat
    var horizontalInset: CGFloat

    static let `default` = WechatRenderTheme(
        templateId: .garden,
        accent: WechatThemePreset.garden.accentColor,
        ink: WechatThemePreset.garden.inkColor,
        tint: WechatThemePreset.garden.tintColor,
        bodyFont: .pingfang,
        bodySize: 16,
        lineSpacing: 10,
        paragraphSpacing: 14,
        letterSpacingPt: 0.3,
        firstLineIndent: 0,
        horizontalInset: 48
    )

    static func from(
        template: String?,
        accentColor: String?,
        font: String?,
        layout: String?,
        lineHeight: String?,
        paragraphGap: String?,
        letterSpacing: String?,
        firstIndent: String?,
        sidePadding: String?
    ) -> WechatRenderTheme {
        let preset = WechatThemePreset(rawValue: template ?? "garden") ?? .garden
        let customAccent = accentColor.flatMap { NSColor(wxHex: $0) }
        let accent = customAccent.map { NSColor.wxDynamic(light: $0, dark: Self.liftForDark($0)) } ?? preset.accentColor
        let tint = customAccent.map { NSColor.wxDynamic(light: Self.mixTint($0), dark: Self.mixDarkTint($0)) } ?? preset.tintColor
        let bodyFont = WechatFontId(rawValue: font ?? "pingfang") ?? .pingfang
        let layoutPreset = WechatLayoutPreset(rawValue: layout ?? "standard") ?? .standard

        let bodySize = layoutPreset.bodySize
        var ls = layoutPreset.lineSpacingPt
        var ps = layoutPreset.paragraphSpacingPt
        var kern = layoutPreset.letterSpacingPt
        var inset = layoutPreset.horizontalInsetPt

        if let lh = lineHeight, !lh.isEmpty {
            switch lh {
            case "1.25": ls = 4
            case "1.5": ls = 7
            case "1.75": ls = 10
            case "2": ls = 14
            case "2.5": ls = 20
            default: break
            }
        }
        if let gap = paragraphGap, !gap.isEmpty, let v = Double(gap) {
            ps = CGFloat(v)
        }
        if let lts = letterSpacing, !lts.isEmpty {
            switch lts {
            case "0": kern = 0
            case "0.05em": kern = 0.8
            case "0.1em": kern = 1.6
            case "0.15em": kern = 2.4
            case "0.2em": kern = 3.2
            default: break
            }
        }
        let indent: CGFloat = (firstIndent == "2em") ? bodySize * 2 : 0
        if let pad = sidePadding, !pad.isEmpty {
            switch pad {
            case "8": inset = 34
            case "16": inset = 48
            case "24": inset = 60
            case "32": inset = 72
            default: break
            }
        }

        return WechatRenderTheme(
            templateId: preset,
            accent: accent,
            ink: preset.inkColor,
            tint: tint,
            bodyFont: bodyFont,
            bodySize: bodySize,
            lineSpacing: ls,
            paragraphSpacing: ps,
            letterSpacingPt: kern,
            firstLineIndent: indent,
            horizontalInset: inset
        )
    }

    private static func mixTint(_ color: NSColor) -> NSColor {
        guard let c = color.usingColorSpace(.sRGB) else { return WechatThemePreset.garden.tintColor }
        let r = c.redComponent * 0.11 + 0.89
        let g = c.greenComponent * 0.11 + 0.89
        let b = c.blueComponent * 0.11 + 0.89
        return NSColor(srgbRed: r, green: g, blue: b, alpha: 1.0)
    }

    private static func liftForDark(_ color: NSColor) -> NSColor {
        guard let c = color.usingColorSpace(.sRGB) else { return color }
        let lum = 0.2126 * c.redComponent + 0.7152 * c.greenComponent + 0.0722 * c.blueComponent
        guard lum < 0.45 else { return color }
        let lift = min(0.55, (0.52 - lum) * 1.1)
        return NSColor(srgbRed: min(1, c.redComponent + (1 - c.redComponent) * lift),
                       green: min(1, c.greenComponent + (1 - c.greenComponent) * lift),
                       blue: min(1, c.blueComponent + (1 - c.blueComponent) * lift),
                       alpha: 1.0)
    }

    private static func mixDarkTint(_ color: NSColor) -> NSColor {
        guard let c = liftForDark(color).usingColorSpace(.sRGB) else {
            return NSColor(srgbRed: 0.18, green: 0.18, blue: 0.20, alpha: 1.0)
        }
        let base: CGFloat = 0.15
        return NSColor(srgbRed: base + c.redComponent * 0.16,
                       green: base + c.greenComponent * 0.16,
                       blue: base + c.blueComponent * 0.16,
                       alpha: 1.0)
    }
}

extension NSAttributedString.Key {
    static let wxBlockKind = NSAttributedString.Key("wx.blockKind")
    static let wxListDepth = NSAttributedString.Key("wx.listDepth")
    static let wxFontId = NSAttributedString.Key("wx.fontId")
    static let wxExplicitFont = NSAttributedString.Key("wx.explicitFont")
    static let wxExplicitSize = NSAttributedString.Key("wx.explicitSize")
    static let wxExplicitColor = NSAttributedString.Key("wx.explicitColor")
    static let wxExplicitBg = NSAttributedString.Key("wx.explicitBg")
    static let wxBold = NSAttributedString.Key("wx.bold")
    static let wxItalic = NSAttributedString.Key("wx.italic")
    static let wxInlineCode = NSAttributedString.Key("wx.inlineCode")
    static let wxCodeBlock = NSAttributedString.Key("wx.codeBlock")
    static let wxTableRow = NSAttributedString.Key("wx.tableRow")
    static let wxComponentId = NSAttributedString.Key("wx.componentId")
    static let wxComponentGroup = NSAttributedString.Key("wx.componentGroup")
    static let wxComponentPart = NSAttributedString.Key("wx.componentPart") // "head" | "body" | "line"
    static let wxImageSrc = NSAttributedString.Key("wx.imageSrc")
    static let wxImageCaption = NSAttributedString.Key("wx.imageCaption")
    static let wxDivider = NSAttributedString.Key("wx.divider")
}

struct WechatMarkdownCodec {
    static let defaultAccent = WechatThemePreset.garden.accentColor
    static let defaultInk = WechatThemePreset.garden.inkColor
    static let quoteInk = NSColor.wxDynamic(
        light: NSColor(srgbRed: 0.392, green: 0.416, blue: 0.451, alpha: 1.0),
        dark: NSColor(srgbRed: 0.68, green: 0.70, blue: 0.74, alpha: 1.0)
    )
    static let codeBg = NSColor.wxDynamic(
        light: NSColor(srgbRed: 0.945, green: 0.953, blue: 0.961, alpha: 1.0),
        dark: NSColor(srgbRed: 0.165, green: 0.172, blue: 0.188, alpha: 1.0)
    )

    /// Components that use `---` to split header and body inside `:::id ... :::`
    static let twoPartComponents: Set<String> = [
        "card", "shadowcard", "qa", "notice", "compare", "reveal", "fold", "rec", "quote",
        "plaincard", "framecard", "tintcard", "rulecard", "ticketcard", "lettercard",
        "bubblecard", "axiscard", "scrollcard"
    ]

    static let titleComponents: Set<String> = [
        "numtitle", "pilltitle", "linetitle", "tagtitle",
        "quiettitle", "frametitle", "bandtitle", "symboltitle",
        "verticaltitle", "gradienttitle", "shadowtitle", "stripetitle", "motiontitle"
    ]

    static func paragraphStyle(
        kind: WechatBlockKind,
        depth: Int = 0,
        alignment: NSTextAlignment = .left,
        theme: WechatRenderTheme = .default
    ) -> NSMutableParagraphStyle {
        let ps = NSMutableParagraphStyle()
        ps.alignment = alignment
        // Pages-style typography: keep lineHeightMultiple = 1.0 and add spacing via lineSpacing
        // so macOS native blue insertion caret stays strictly glyph-height!
        ps.lineHeightMultiple = 1.0
        ps.lineSpacing = theme.lineSpacing
        switch kind {
        case .h1:
            ps.paragraphSpacingBefore = 18
            ps.paragraphSpacing = max(10, theme.paragraphSpacing * 0.85)
        case .h2:
            ps.paragraphSpacingBefore = 24
            ps.paragraphSpacing = max(12, theme.paragraphSpacing * 0.85)
            if theme.templateId.h2HasLeftPadding {
                ps.firstLineHeadIndent = 12
                ps.headIndent = 12
            }
        case .h3:
            ps.paragraphSpacingBefore = 16
            ps.paragraphSpacing = max(6, theme.paragraphSpacing * 0.65)
        case .quote:
            ps.firstLineHeadIndent = 14
            ps.headIndent = 14
            ps.paragraphSpacing = theme.paragraphSpacing
        case .orderedList, .bulletList:
            let indent = CGFloat(depth + 1) * 24
            ps.firstLineHeadIndent = CGFloat(depth) * 24
            ps.headIndent = indent
            ps.paragraphSpacing = max(4, theme.paragraphSpacing * 0.45)
        case .paragraph:
            ps.firstLineHeadIndent = theme.firstLineIndent
            ps.paragraphSpacing = theme.paragraphSpacing
        }
        return ps
    }

    static func baseAttributes(
        kind: WechatBlockKind,
        depth: Int = 0,
        alignment: NSTextAlignment = .left,
        theme: WechatRenderTheme = .default
    ) -> [NSAttributedString.Key: Any] {
        let size: CGFloat
        let bold: Bool
        let color: NSColor
        switch kind {
        case .h1: size = 25; bold = true; color = theme.accent
        case .h2: size = 21; bold = true; color = theme.accent
        case .h3: size = 18; bold = true; color = theme.accent
        case .quote: size = max(14.5, theme.bodySize - 0.5); bold = false; color = quoteInk
        case .orderedList, .bulletList, .paragraph: size = theme.bodySize; bold = false; color = theme.ink
        }
        var attrs: [NSAttributedString.Key: Any] = [
            .font: theme.bodyFont.nsFont(size: size, bold: bold),
            .foregroundColor: color,
            .paragraphStyle: paragraphStyle(kind: kind, depth: depth, alignment: alignment, theme: theme),
            .wxBlockKind: kind.rawValue,
            .wxListDepth: depth,
            .wxFontId: theme.bodyFont.rawValue
        ]
        if kind == .paragraph || kind == .orderedList || kind == .bulletList {
            attrs[.kern] = theme.letterSpacingPt
        }
        return attrs
    }

    static func bulletPrefix(depth: Int) -> String {
        switch depth % 3 {
        case 0: return "• "
        case 1: return "◦ "
        default: return "▪ "
        }
    }

    static func makeImageAttachment(image: NSImage, src: String, caption: String, maxWidth: CGFloat = 600) -> NSAttributedString {
        let scaled = scaledImage(image, maxWidth: maxWidth)
        let attachment = NSTextAttachment()
        attachment.image = scaled
        attachment.bounds = CGRect(origin: .zero, size: scaled.size)
        let attr = NSMutableAttributedString(attachment: attachment)
        let ps = NSMutableParagraphStyle()
        ps.alignment = .center
        ps.paragraphSpacingBefore = 8
        ps.paragraphSpacing = 14
        attr.addAttributes([
            .paragraphStyle: ps,
            .wxImageSrc: src,
            .wxImageCaption: caption,
            .wxBlockKind: WechatBlockKind.paragraph.rawValue
        ], range: NSRange(location: 0, length: attr.length))
        return attr
    }

    static func placeholderImage(label: String) -> NSImage {
        let size = NSSize(width: 480, height: 110)
        let img = NSImage(size: size)
        img.lockFocus()
        NSColor.controlBackgroundColor.setFill()
        NSBezierPath(roundedRect: NSRect(origin: .zero, size: size), xRadius: 8, yRadius: 8).fill()
        NSColor.separatorColor.setStroke()
        let border = NSBezierPath(roundedRect: NSRect(origin: .zero, size: size).insetBy(dx: 1, dy: 1), xRadius: 8, yRadius: 8)
        border.lineWidth = 1
        border.stroke()
        let attrs: [NSAttributedString.Key: Any] = [
            .font: WechatFontId.pingfang.nsFont(size: 13),
            .foregroundColor: NSColor.secondaryLabelColor
        ]
        let str = "🖼  \(label)" as NSString
        let strSize = str.size(withAttributes: attrs)
        str.draw(at: NSPoint(x: (size.width - strSize.width) / 2, y: (size.height - strSize.height) / 2), withAttributes: attrs)
        img.unlockFocus()
        return img
    }

    static func scaledImage(_ image: NSImage, maxWidth: CGFloat = 620) -> NSImage {
        let orig = image.size
        guard orig.width > 0 && orig.height > 0 else { return image }
        let ratio = min(1.0, maxWidth / orig.width)
        let target = NSSize(width: floor(orig.width * ratio), height: floor(orig.height * ratio))
        if ratio >= 0.99 { return image }
        let out = NSImage(size: target)
        out.lockFocus()
        image.draw(in: NSRect(origin: .zero, size: target), from: .zero, operation: .sourceOver, fraction: 1.0)
        out.unlockFocus()
        return out
    }

    // MARK: - Decode Markdown -> WYSIWYG NSAttributedString (Zero raw ::: or markdown syntax!)

    static func decode(
        markdown: String,
        theme: WechatRenderTheme = .default,
        resolveImage: ((String) -> NSImage?)? = nil
    ) -> NSAttributedString {
        let result = NSMutableAttributedString()
        let lines = markdown.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var i = 0
        var align: NSTextAlignment = .left
        var counters: [Int] = []

        func appendNewlineIfNeeded(_ attrs: [NSAttributedString.Key: Any]) {
            if result.length > 0 {
                result.append(NSAttributedString(string: "\n", attributes: attrs))
            }
        }

        func appendParagraph(_ text: String, kind: WechatBlockKind, depth: Int = 0, prefix: String = "") {
            let base = baseAttributes(kind: kind, depth: depth, alignment: align, theme: theme)
            appendNewlineIfNeeded(base)
            if !prefix.isEmpty {
                result.append(NSAttributedString(string: prefix, attributes: base))
            }
            result.append(parseInline(text, base: base, kind: kind, theme: theme))
        }

        while i < lines.count {
            let raw = lines[i]
            let trimmed = raw.trimmingCharacters(in: .whitespaces)

            if trimmed.isEmpty || trimmed.hasPrefix("<!-- wx:paragraph-styles") {
                if trimmed.isEmpty { counters.removeAll() }
                i += 1
                continue
            }

            // Alignment directive
            if trimmed.hasPrefix(":::align ") {
                let dir = trimmed.dropFirst(":::align ".count).trimmingCharacters(in: .whitespaces)
                align = dir == "center" ? .center : dir == "right" ? .right : dir == "justify" ? .justified : .left
                i += 1
                continue
            }
            if trimmed == ":::" && align != .left {
                align = .left
                i += 1
                continue
            }

            // Fenced code blocks ``` ... ```
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                counters.removeAll()
                let fence = trimmed.hasPrefix("```") ? "```" : "~~~"
                var codeLines: [String] = []
                i += 1
                while i < lines.count {
                    if lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(fence) {
                        i += 1
                        break
                    }
                    codeLines.append(lines[i])
                    i += 1
                }
                let ps = NSMutableParagraphStyle()
                ps.firstLineHeadIndent = 14
                ps.headIndent = 14
                ps.lineSpacing = 5
                ps.paragraphSpacing = 4
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: WechatFontId.mono.nsFont(size: 13.5),
                    .foregroundColor: theme.ink,
                    .paragraphStyle: ps,
                    .wxCodeBlock: true,
                    .wxBlockKind: WechatBlockKind.paragraph.rawValue
                ]
                for line in (codeLines.isEmpty ? [""] : codeLines) {
                    appendNewlineIfNeeded(attrs)
                    result.append(NSAttributedString(string: line, attributes: attrs))
                }
                continue
            }

            // WeChat Component blocks :::id ... ::: rendered cleanly as WYSIWYG (NO raw ::: visible!)
            if trimmed.hasPrefix(":::") && trimmed.count > 3 {
                counters.removeAll()
                let compId = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var innerLines: [String] = []
                i += 1
                while i < lines.count {
                    let t = lines[i].trimmingCharacters(in: .whitespaces)
                    if t == ":::" {
                        i += 1
                        break
                    }
                    innerLines.append(lines[i])
                    i += 1
                }
                let groupId = UUID().uuidString
                appendComponentBlock(
                    compId: compId,
                    groupId: groupId,
                    innerLines: innerLines,
                    theme: theme,
                    resolveImage: resolveImage,
                    into: result,
                    appendNewline: appendNewlineIfNeeded
                )
                continue
            }

            // Standalone Markdown image
            if let img = parseImageLine(trimmed) {
                counters.removeAll()
                let nsImg = resolveImage?(img.src) ?? placeholderImage(label: img.caption.isEmpty ? img.src : "\(img.src) · \(img.caption)")
                let base = baseAttributes(kind: .paragraph, theme: theme)
                appendNewlineIfNeeded(base)
                result.append(makeImageAttachment(image: nsImg, src: img.src, caption: img.caption))
                i += 1
                continue
            }

            // Markdown table rows | a | b |
            if trimmed.hasPrefix("|") && trimmed.hasSuffix("|") && trimmed.count > 2 {
                counters.removeAll()
                let ps = NSMutableParagraphStyle()
                ps.lineSpacing = 6
                ps.paragraphSpacing = 4
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: WechatFontId.mono.nsFont(size: 13.5),
                    .foregroundColor: theme.ink,
                    .paragraphStyle: ps,
                    .wxTableRow: true,
                    .wxBlockKind: WechatBlockKind.paragraph.rawValue
                ]
                appendNewlineIfNeeded(attrs)
                result.append(NSAttributedString(string: trimmed, attributes: attrs))
                i += 1
                continue
            }

            // Horizontal divider
            if trimmed == "---" || trimmed == "***" || trimmed == "___" {
                counters.removeAll()
                var attrs = baseAttributes(kind: .paragraph, alignment: .center, theme: theme)
                attrs[.foregroundColor] = theme.accent.withAlphaComponent(0.45)
                attrs[.wxDivider] = true
                appendNewlineIfNeeded(attrs)
                result.append(NSAttributedString(string: "────────────────────────", attributes: attrs))
                i += 1
                continue
            }

            if trimmed.hasPrefix("### ") {
                counters.removeAll()
                appendParagraph(String(trimmed.dropFirst(4)), kind: .h3)
                i += 1
                continue
            }
            if trimmed.hasPrefix("## ") {
                counters.removeAll()
                appendParagraph(String(trimmed.dropFirst(3)), kind: .h2)
                i += 1
                continue
            }
            if trimmed.hasPrefix("# ") {
                counters.removeAll()
                appendParagraph(String(trimmed.dropFirst(2)), kind: .h1)
                i += 1
                continue
            }
            if trimmed.hasPrefix(">") {
                counters.removeAll()
                let content = trimmed.hasPrefix("> ") ? String(trimmed.dropFirst(2)) : String(trimmed.dropFirst(1))
                appendParagraph(content, kind: .quote)
                i += 1
                continue
            }

            // Lists with clamped depth so numbering never skips levels (1. -> 1.1. -> 1.1.1.)
            let leadingSpaces = raw.prefix(while: { $0 == " " || $0 == "\t" })
                .reduce(0) { $0 + ($1 == "\t" ? 2 : 1) }
            let rawDepth = min(4, leadingSpaces / 2)

            if let range = trimmed.range(of: #"^(\d+)\.(?:\s+(.*))?$"#, options: .regularExpression) {
                let matched = String(trimmed[range])
                let parts = matched.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
                let body = parts.count > 1 ? String(parts[1]).trimmingCharacters(in: .whitespaces) : ""
                let depth = min(rawDepth, counters.count)
                while counters.count <= depth { counters.append(0) }
                if counters.count > depth + 1 { counters.removeLast(counters.count - (depth + 1)) }
                counters[depth] += 1
                let label = counters.map(String.init).joined(separator: ".") + ". "
                appendParagraph(body, kind: .orderedList, depth: depth, prefix: label)
                i += 1
                continue
            }

            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") || trimmed == "-" || trimmed == "*" {
                counters.removeAll()
                let body = trimmed.count > 2 ? String(trimmed.dropFirst(2)) : ""
                appendParagraph(body, kind: .bulletList, depth: rawDepth, prefix: bulletPrefix(depth: rawDepth))
                i += 1
                continue
            }

            counters.removeAll()
            appendParagraph(trimmed, kind: .paragraph)
            i += 1
        }

        if result.length == 0 {
            return NSAttributedString(string: "", attributes: baseAttributes(kind: .paragraph, theme: theme))
        }
        return result
    }

    private static func appendComponentBlock(
        compId: String,
        groupId: String,
        innerLines: [String],
        theme: WechatRenderTheme,
        resolveImage: ((String) -> NSImage?)?,
        into result: NSMutableAttributedString,
        appendNewline: ([NSAttributedString.Key: Any]) -> Void
    ) {
        let nonEmpty = innerLines.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard !nonEmpty.isEmpty else { return }

        // Helper: visually split `｜` or `|` segments without injecting explicit serialization attributes (100% lossless round-trip)
        func appendPipeStyledLine(
            _ line: String,
            primaryAttrs: [NSAttributedString.Key: Any],
            secondaryAttrs: [NSAttributedString.Key: Any],
            leadingBadgeAttrs: [NSAttributedString.Key: Any]? = nil,
            kind: WechatBlockKind
        ) {
            let sepChar: Character? = line.contains("｜") ? "｜" : (line.contains("|") ? "|" : nil)
            guard let sepChar else {
                result.append(parseInline(line, base: primaryAttrs, kind: kind, theme: theme))
                return
            }
            let sepStr = String(sepChar)
            let parts = line.split(separator: sepChar, omittingEmptySubsequences: false).map(String.init)
            var sepAttrs = secondaryAttrs
            sepAttrs[.foregroundColor] = theme.accent.withAlphaComponent(0.32)
            for (idx, part) in parts.enumerated() {
                if idx > 0 {
                    result.append(NSAttributedString(string: sepStr, attributes: sepAttrs))
                }
                let attrs: [NSAttributedString.Key: Any]
                if idx == 0, let badge = leadingBadgeAttrs, parts.count >= 2 {
                    attrs = badge
                } else if idx == 0 || (leadingBadgeAttrs != nil && idx == 1) {
                    attrs = primaryAttrs
                } else {
                    attrs = secondaryAttrs
                }
                result.append(parseInline(part, base: attrs, kind: kind, theme: theme))
            }
        }

        // Style 1: Title Components (single-line decorative heading)
        if titleComponents.contains(compId) {
            let ps = NSMutableParagraphStyle()
            ps.alignment = ["pilltitle", "linetitle", "frametitle", "symboltitle", "shadowtitle"].contains(compId) ? .center : .left
            ps.firstLineHeadIndent = compId == "numtitle" ? 16 : 14
            ps.headIndent = compId == "numtitle" ? 16 : 14
            ps.paragraphSpacingBefore = 14
            ps.paragraphSpacing = 12
            ps.lineSpacing = 6
            let isBand = compId == "bandtitle" || compId == "pilltitle"
            var attrs: [NSAttributedString.Key: Any] = [
                .font: theme.bodyFont.nsFont(size: 19, bold: true),
                .foregroundColor: isBand ? NSColor.white : theme.accent,
                .paragraphStyle: ps,
                .wxBlockKind: WechatBlockKind.paragraph.rawValue,
                .wxComponentId: compId,
                .wxComponentGroup: groupId,
                .wxComponentPart: "line"
            ]
            if compId == "shadowtitle" {
                let sh = NSShadow()
                sh.shadowOffset = NSSize(width: 2.5, height: -2.5)
                sh.shadowBlurRadius = 0
                sh.shadowColor = theme.accent.withAlphaComponent(0.28)
                attrs[.shadow] = sh
            }
            var subAttrs = attrs
            subAttrs[.font] = theme.bodyFont.nsFont(size: 13.5, bold: false)
            subAttrs[.foregroundColor] = isBand ? NSColor.white.withAlphaComponent(0.84) : theme.accent.withAlphaComponent(0.72)
            subAttrs[.shadow] = nil

            var badgeAttrs: [NSAttributedString.Key: Any]? = nil
            if compId == "numtitle" {
                var b = attrs
                b[.font] = theme.bodyFont.nsFont(size: 15, bold: true)
                b[.foregroundColor] = NSColor.white
                b[.backgroundColor] = theme.accent
                badgeAttrs = b
            }

            for line in nonEmpty {
                appendNewline(attrs)
                appendPipeStyledLine(line, primaryAttrs: attrs, secondaryAttrs: subAttrs, leadingBadgeAttrs: badgeAttrs, kind: .h2)
            }
            return
        }

        // Style 2: Two-part Card / Compare / QA / Quote / Notice Components (split on ---)
        if let divIdx = nonEmpty.firstIndex(of: "---"), twoPartComponents.contains(compId) {
            let headLines = Array(nonEmpty[..<divIdx])
            let bodyLines = Array(nonEmpty[(divIdx + 1)...])
            let leftIndent: CGFloat = compId == "qa" ? 40 : (compId == "quote" ? 28 : 16)

            let headPS = NSMutableParagraphStyle()
            headPS.firstLineHeadIndent = leftIndent
            headPS.headIndent = leftIndent
            headPS.paragraphSpacingBefore = 14
            headPS.paragraphSpacing = (compId == "compare" || compId == "qa" || compId == "reveal" || compId == "fold") ? 14 : 8
            headPS.lineSpacing = 6
            let headAttrs: [NSAttributedString.Key: Any] = [
                .font: theme.bodyFont.nsFont(size: compId == "quote" ? 16.5 : 15.5, bold: compId != "compare"),
                .foregroundColor: compId == "card" ? NSColor.white : (compId == "compare" ? theme.ink : theme.accent),
                .paragraphStyle: headPS,
                .wxBlockKind: WechatBlockKind.paragraph.rawValue,
                .wxComponentId: compId,
                .wxComponentGroup: groupId,
                .wxComponentPart: "head"
            ]

            let bodyPS = NSMutableParagraphStyle()
            bodyPS.firstLineHeadIndent = leftIndent
            bodyPS.headIndent = leftIndent
            bodyPS.paragraphSpacing = 14
            bodyPS.lineSpacing = theme.lineSpacing
            let bodyAttrs: [NSAttributedString.Key: Any] = [
                .font: theme.bodyFont.nsFont(size: compId == "quote" ? 13.5 : max(14.5, theme.bodySize - 0.5)),
                .foregroundColor: compId == "quote" ? quoteInk : theme.ink,
                .paragraphStyle: bodyPS,
                .wxBlockKind: WechatBlockKind.paragraph.rawValue,
                .wxComponentId: compId,
                .wxComponentGroup: groupId,
                .wxComponentPart: "body"
            ]

            for line in headLines {
                appendNewline(headAttrs)
                result.append(parseInline(line, base: headAttrs, kind: .h3, theme: theme))
            }
            for line in bodyLines {
                appendNewline(bodyAttrs)
                result.append(parseInline(line, base: bodyAttrs, kind: .paragraph, theme: theme))
            }
            return
        }

        // Style 3: Structured Layout / Interactive / Guide / Gallery Components
        let linePS = NSMutableParagraphStyle()
        let isCentered = ["follow", "engage", "split", "pathline", "ticker"].contains(compId)
        linePS.alignment = isCentered ? .center : .left
        let indent: CGFloat
        switch compId {
        case "steps": indent = 38
        case "timeline": indent = 32
        case "metrics": indent = 18
        case "split", "pathline", "ticker": indent = 12
        default: indent = 16
        }
        linePS.firstLineHeadIndent = indent
        linePS.headIndent = indent
        linePS.paragraphSpacingBefore = (compId == "split" || compId == "pathline" || compId == "ticker") ? 14 : 4
        linePS.paragraphSpacing = (compId == "metrics" || compId == "steps" || compId == "timeline") ? 14 : (compId == "engage" ? 28 : 8)
        linePS.lineSpacing = 6

        let lineAttrs: [NSAttributedString.Key: Any] = [
            .font: theme.bodyFont.nsFont(size: 15, bold: ["follow", "split", "ticker"].contains(compId)),
            .foregroundColor: ["follow", "split", "engage", "pathline", "ticker"].contains(compId) ? theme.accent : theme.ink,
            .paragraphStyle: linePS,
            .wxBlockKind: WechatBlockKind.paragraph.rawValue,
            .wxComponentId: compId,
            .wxComponentGroup: groupId,
            .wxComponentPart: "line"
        ]

        var pipePrimary = lineAttrs
        var pipeSecondary = lineAttrs
        if compId == "metrics" {
            pipePrimary[.font] = theme.bodyFont.nsFont(size: 20, bold: true)
            pipePrimary[.foregroundColor] = theme.accent
            pipeSecondary[.font] = theme.bodyFont.nsFont(size: 14, bold: false)
            pipeSecondary[.foregroundColor] = theme.ink.withAlphaComponent(0.85)
        } else if compId == "timeline" {
            pipePrimary[.font] = theme.bodyFont.nsFont(size: 14.5, bold: true)
            pipePrimary[.foregroundColor] = theme.accent
            pipeSecondary[.font] = theme.bodyFont.nsFont(size: 15, bold: false)
            pipeSecondary[.foregroundColor] = theme.ink
        } else if compId == "follow" {
            pipePrimary[.font] = theme.bodyFont.nsFont(size: 15.5, bold: true)
            pipePrimary[.foregroundColor] = theme.accent
            pipeSecondary[.font] = theme.bodyFont.nsFont(size: 13.5, bold: false)
            pipeSecondary[.foregroundColor] = quoteInk
        }

        for line in nonEmpty {
            if let img = parseImageLine(line) {
                let nsImg = resolveImage?(img.src) ?? placeholderImage(label: img.caption.isEmpty ? img.src : "\(img.src) · \(img.caption)")
                let att = NSMutableAttributedString(attributedString: makeImageAttachment(image: nsImg, src: img.src, caption: img.caption))
                att.addAttributes([
                    .wxComponentId: compId,
                    .wxComponentGroup: groupId,
                    .wxComponentPart: "line"
                ], range: NSRange(location: 0, length: att.length))
                appendNewline(lineAttrs)
                result.append(att)
            } else if ["metrics", "timeline", "follow"].contains(compId) {
                appendNewline(lineAttrs)
                appendPipeStyledLine(line, primaryAttrs: pipePrimary, secondaryAttrs: pipeSecondary, kind: .paragraph)
            } else {
                appendNewline(lineAttrs)
                result.append(parseInline(line, base: lineAttrs, kind: .paragraph, theme: theme))
            }
        }
    }

    private static func parseImageLine(_ trimmed: String) -> (caption: String, src: String)? {
        guard let regex = try? NSRegularExpression(pattern: #"^!\[([^\]]*)\]\((.+)\)$"#),
              let m = regex.firstMatch(in: trimmed, range: NSRange(location: 0, length: (trimmed as NSString).length)) else {
            return nil
        }
        let ns = trimmed as NSString
        let caption = ns.substring(with: m.range(at: 1))
        var src = ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespaces)
        if src.hasPrefix("<") && src.hasSuffix(">") {
            src = String(src.dropFirst().dropLast())
        }
        return (caption, src)
    }

    private static func parseInline(
        _ text: String,
        base: [NSAttributedString.Key: Any],
        kind: WechatBlockKind,
        theme: WechatRenderTheme
    ) -> NSAttributedString {
        let out = NSMutableAttributedString()
        let ns = text as NSString
        let pattern = #"(`([^`\n]+)`)|(\[([^\]\n]+)\]\((https://[^\s()]+)\))|(\*\*([^\n*]+?)\*\*)|(\*([^\n*]+?)\*)|(\+\+([^\n+]+?)\+\+)|(~~([^\n~]+?)~~)|(\[color=(#[0-9a-fA-F]{6})\](.*?)\[/color\])|(\[bg=(#[0-9a-fA-F]{6})\](.*?)\[/bg\])|(\[size=(\d{2})\](.*?)\[/size\])|(\[font=([a-z]+)\](.*?)\[/font\])"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else {
            return NSAttributedString(string: text, attributes: base)
        }
        var offset = 0
        let baseFont = (base[.font] as? NSFont) ?? theme.bodyFont.nsFont(size: theme.bodySize)
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        for m in matches {
            if m.range.location > offset {
                let plain = ns.substring(with: NSRange(location: offset, length: m.range.location - offset))
                out.append(NSAttributedString(string: plain, attributes: base))
            }
            var attrs = base
            if m.range(at: 2).location != NSNotFound {
                let code = ns.substring(with: m.range(at: 2))
                attrs[.font] = WechatFontId.mono.nsFont(size: max(12, baseFont.pointSize - 1.5))
                attrs[.foregroundColor] = theme.accent
                attrs[.backgroundColor] = codeBg
                attrs[.wxInlineCode] = true
                out.append(NSAttributedString(string: code, attributes: attrs))
            } else if m.range(at: 4).location != NSNotFound {
                let label = ns.substring(with: m.range(at: 4))
                let href = ns.substring(with: m.range(at: 5))
                if let url = URL(string: href) {
                    attrs[.link] = url
                    attrs[.foregroundColor] = theme.accent
                    attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
                }
                out.append(NSAttributedString(string: label, attributes: attrs))
            } else if m.range(at: 7).location != NSNotFound {
                let inner = ns.substring(with: m.range(at: 7))
                attrs[.font] = NSFontManager.shared.convert(baseFont, toHaveTrait: .boldFontMask)
                attrs[.wxBold] = true
                if kind == .paragraph || kind == .orderedList || kind == .bulletList {
                    if attrs[.wxExplicitColor] == nil {
                        attrs[.foregroundColor] = theme.accent
                    }
                }
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            } else if m.range(at: 9).location != NSNotFound {
                let inner = ns.substring(with: m.range(at: 9))
                attrs[.font] = NSFontManager.shared.convert(baseFont, toHaveTrait: .italicFontMask)
                attrs[.wxItalic] = true
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            } else if m.range(at: 11).location != NSNotFound {
                let inner = ns.substring(with: m.range(at: 11))
                attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            } else if m.range(at: 13).location != NSNotFound {
                let inner = ns.substring(with: m.range(at: 13))
                attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            } else if m.range(at: 15).location != NSNotFound {
                let hex = ns.substring(with: m.range(at: 15))
                let inner = ns.substring(with: m.range(at: 16))
                if let c = NSColor(wxHex: hex) {
                    attrs[.foregroundColor] = c
                    attrs[.wxExplicitColor] = hex.lowercased()
                }
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            } else if m.range(at: 18).location != NSNotFound {
                let hex = ns.substring(with: m.range(at: 18))
                let inner = ns.substring(with: m.range(at: 19))
                if let c = NSColor(wxHex: hex) {
                    attrs[.backgroundColor] = c
                    attrs[.wxExplicitBg] = hex.lowercased()
                }
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            } else if m.range(at: 21).location != NSNotFound {
                let sz = CGFloat(Double(ns.substring(with: m.range(at: 21))) ?? Double(theme.bodySize))
                let inner = ns.substring(with: m.range(at: 22))
                attrs[.font] = NSFontManager.shared.convert(baseFont, toSize: sz)
                attrs[.wxExplicitSize] = Int(sz)
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            } else if m.range(at: 24).location != NSNotFound {
                let fid = ns.substring(with: m.range(at: 24))
                let inner = ns.substring(with: m.range(at: 25))
                if let wf = WechatFontId(rawValue: fid) {
                    attrs[.font] = wf.nsFont(size: baseFont.pointSize)
                    attrs[.wxFontId] = fid
                    attrs[.wxExplicitFont] = fid
                }
                out.append(parseInline(inner, base: attrs, kind: kind, theme: theme))
            }
            offset = m.range.location + m.range.length
        }
        if offset < ns.length {
            let tail = ns.substring(from: offset)
            out.append(NSAttributedString(string: tail, attributes: base))
        }
        return out
    }

    // MARK: - Encode WYSIWYG NSAttributedString -> Clean WeChat Markdown (Lossless Round-Trip)

    static func encode(attributed: NSAttributedString, theme: WechatRenderTheme = .default) -> String {
        let full = attributed.string as NSString
        var blocks: [String] = []
        var loc = 0
        var orderedCounters: [Int] = []

        // State for grouping consecutive code block lines, table rows, or component paragraphs
        var openCodeLines: [String]? = nil
        var openTableLines: [String]? = nil
        var openComp: (id: String, group: String, head: [String], body: [String], lines: [String])? = nil

        func flushCode() {
            guard let lines = openCodeLines else { return }
            blocks.append("```\n" + lines.joined(separator: "\n") + "\n```")
            openCodeLines = nil
        }

        func flushTable() {
            guard let rows = openTableLines else { return }
            blocks.append(rows.joined(separator: "\n"))
            openTableLines = nil
        }

        func flushComponent() {
            guard let c = openComp else { return }
            if !c.head.isEmpty || !c.body.isEmpty {
                let h = c.head.isEmpty ? ["标题"] : c.head
                let b = c.body.isEmpty ? ["内容"] : c.body
                blocks.append(":::\(c.id)\n" + h.joined(separator: "\n") + "\n---\n" + b.joined(separator: "\n") + "\n:::")
            } else if !c.lines.isEmpty {
                blocks.append(":::\(c.id)\n" + c.lines.joined(separator: "\n") + "\n:::")
            }
            openComp = nil
        }

        while loc < full.length {
            let paraRange = full.paragraphRange(for: NSRange(location: loc, length: 0))
            var contentRange = paraRange
            if contentRange.length > 0 && full.character(at: contentRange.location + contentRange.length - 1) == 10 {
                contentRange.length -= 1
            }
            loc = paraRange.location + paraRange.length

            if contentRange.length == 0 {
                flushCode(); flushTable(); flushComponent()
                orderedCounters.removeAll()
                continue
            }

            let attrs = attributed.attributes(at: contentRange.location, effectiveRange: nil)

            // 1. Code block lines
            if (attrs[.wxCodeBlock] as? Bool) == true {
                flushTable(); flushComponent()
                orderedCounters.removeAll()
                let rawLine = full.substring(with: contentRange)
                if openCodeLines == nil { openCodeLines = [] }
                openCodeLines?.append(rawLine)
                continue
            } else {
                flushCode()
            }

            // 2. Table rows
            if (attrs[.wxTableRow] as? Bool) == true {
                flushComponent()
                orderedCounters.removeAll()
                let rawLine = full.substring(with: contentRange)
                if openTableLines == nil { openTableLines = [] }
                openTableLines?.append(rawLine)
                continue
            } else {
                flushTable()
            }

            // 3. WeChat Component paragraphs
            if let compId = attrs[.wxComponentId] as? String,
               let groupId = attrs[.wxComponentGroup] as? String {
                orderedCounters.removeAll()
                if openComp?.group != groupId {
                    flushComponent()
                    openComp = (compId, groupId, [], [], [])
                }
                let part = (attrs[.wxComponentPart] as? String) ?? "line"
                let lineMd: String
                if let imgSrc = attrs[.wxImageSrc] as? String, !imgSrc.isEmpty {
                    let cap = (attrs[.wxImageCaption] as? String) ?? ""
                    lineMd = "![\(cap)](<\(imgSrc)>)"
                } else {
                    lineMd = serializeInline(attributed.attributedSubstring(from: contentRange), kind: part == "head" ? .h3 : .paragraph, defaultFont: theme.bodyFont)
                }
                if part == "head" {
                    openComp?.head.append(lineMd)
                } else if part == "body" {
                    openComp?.body.append(lineMd)
                } else {
                    openComp?.lines.append(lineMd)
                }
                continue
            } else {
                flushComponent()
            }

            // 4. Standalone Image
            if let imgSrc = attrs[.wxImageSrc] as? String, !imgSrc.isEmpty {
                orderedCounters.removeAll()
                let cap = (attrs[.wxImageCaption] as? String) ?? ""
                blocks.append("![\(cap)](<\(imgSrc)>)")
                continue
            }

            // 5. Divider
            if (attrs[.wxDivider] as? Bool) == true {
                orderedCounters.removeAll()
                blocks.append("---")
                continue
            }

            let kindStr = (attrs[.wxBlockKind] as? String) ?? WechatBlockKind.paragraph.rawValue
            let kind = WechatBlockKind(rawValue: kindStr) ?? .paragraph
            let depth = (attrs[.wxListDepth] as? Int) ?? 0
            let ps = attrs[.paragraphStyle] as? NSParagraphStyle
            let align = ps?.alignment ?? .left

            let rawSub = attributed.attributedSubstring(from: contentRange)
            var inlineMd = serializeInline(rawSub, kind: kind, defaultFont: theme.bodyFont)

            if kind == .orderedList {
                inlineMd = inlineMd.replacingOccurrences(of: #"^\d+(?:\.\d+)*\.\s*"#, with: "", options: .regularExpression)
                let clampedDepth = min(depth, orderedCounters.count)
                while orderedCounters.count <= clampedDepth { orderedCounters.append(0) }
                if orderedCounters.count > clampedDepth + 1 { orderedCounters.removeLast(orderedCounters.count - (clampedDepth + 1)) }
                orderedCounters[clampedDepth] += 1
                let indent = String(repeating: "  ", count: clampedDepth)
                let line = "\(indent)\(orderedCounters[clampedDepth]). \(inlineMd)"
                blocks.append(wrapAlign(line, align: align))
                continue
            } else {
                orderedCounters.removeAll()
            }

            if kind == .bulletList {
                inlineMd = inlineMd.replacingOccurrences(of: #"^[•◦▪]\s*"#, with: "", options: .regularExpression)
                let indent = String(repeating: "  ", count: depth)
                blocks.append(wrapAlign("\(indent)- \(inlineMd)", align: align))
                continue
            }

            let blockLine: String
            switch kind {
            case .h1: blockLine = "# \(inlineMd)"
            case .h2: blockLine = "## \(inlineMd)"
            case .h3: blockLine = "### \(inlineMd)"
            case .quote: blockLine = "> \(inlineMd)"
            default: blockLine = inlineMd
            }
            blocks.append(wrapAlign(blockLine, align: align))
        }

        flushCode()
        flushTable()
        flushComponent()

        var out: [String] = []
        for (idx, line) in blocks.enumerated() {
            if idx > 0 {
                let prev = blocks[idx - 1]
                let prevIsList = prev.range(of: #"^\s*(?:-|\d+\.)\s"#, options: .regularExpression) != nil
                let curIsList = line.range(of: #"^\s*(?:-|\d+\.)\s"#, options: .regularExpression) != nil
                if !(prevIsList && curIsList) {
                    out.append("")
                }
            }
            out.append(line)
        }
        return out.joined(separator: "\n")
    }

    private static func wrapAlign(_ md: String, align: NSTextAlignment) -> String {
        switch align {
        case .center: return ":::align center\n\(md)\n:::"
        case .right: return ":::align right\n\(md)\n:::"
        case .justified: return ":::align justify\n\(md)\n:::"
        default: return md
        }
    }

    private static func serializeInline(_ attrStr: NSAttributedString, kind: WechatBlockKind, defaultFont: WechatFontId) -> String {
        var out = ""
        attrStr.enumerateAttributes(in: NSRange(location: 0, length: attrStr.length)) { attrs, range, _ in
            if let imgSrc = attrs[.wxImageSrc] as? String, !imgSrc.isEmpty {
                let cap = (attrs[.wxImageCaption] as? String) ?? ""
                out += "![\(cap)](<\(imgSrc)>)"
                return
            }
            let piece = (attrStr.string as NSString).substring(with: range)
                .replacingOccurrences(of: "\u{FFFC}", with: "")
            if piece.isEmpty { return }
            if (attrs[.wxInlineCode] as? Bool) == true {
                out += "`\(piece)`"
                return
            }
            if let url = attrs[.link] as? URL {
                out += "[\(piece)](\(url.absoluteString))"
                return
            }
            if let urlStr = attrs[.link] as? String, !urlStr.isEmpty {
                out += "[\(piece)](\(urlStr))"
                return
            }

            var text = piece
            let isBold = (attrs[.wxBold] as? Bool) == true
            let isItalic = (attrs[.wxItalic] as? Bool) == true
            let isUnderline = ((attrs[.underlineStyle] as? Int) ?? 0) != 0
            let isStrike = ((attrs[.strikethroughStyle] as? Int) ?? 0) != 0
            if isStrike { text = "~~\(text)~~" }
            if isUnderline { text = "++\(text)++" }
            if isItalic { text = "*\(text)*" }
            if isBold && kind != .h1 && kind != .h2 && kind != .h3 { text = "**\(text)**" }
            if let bg = attrs[.wxExplicitBg] as? String { text = "[bg=\(bg)]\(text)[/bg]" }
            if let color = attrs[.wxExplicitColor] as? String { text = "[color=\(color)]\(text)[/color]" }
            if let sz = attrs[.wxExplicitSize] as? Int { text = "[size=\(sz)]\(text)[/size]" }
            if let fid = attrs[.wxExplicitFont] as? String, !fid.isEmpty {
                text = "[font=\(fid)]\(text)[/font]"
            }
            out += text
        }
        return out
    }
}

extension NSColor {
    static func wxDynamic(light: NSColor, dark: NSColor) -> NSColor {
        NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light
        }
    }

    convenience init?(wxHex: String) {
        let cleaned = wxHex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        guard cleaned.count == 6, let value = UInt64(cleaned, radix: 16) else { return nil }
        let r = CGFloat((value >> 16) & 0xFF) / 255.0
        let g = CGFloat((value >> 8) & 0xFF) / 255.0
        let b = CGFloat(value & 0xFF) / 255.0
        self.init(srgbRed: r, green: g, blue: b, alpha: 1.0)
    }

    var wxHexString: String? {
        guard let c = usingColorSpace(.sRGB) else { return nil }
        let r = Int(round(c.redComponent * 255))
        let g = Int(round(c.greenComponent * 255))
        let b = Int(round(c.blueComponent * 255))
        return String(format: "#%02x%02x%02x", r, g, b)
    }
}
