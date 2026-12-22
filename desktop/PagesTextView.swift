import AppKit
import SwiftUI

struct OutlineHeading: Identifiable, Hashable {
    let id: Int
    let level: Int
    let text: String
    let location: Int
}

@MainActor
final class EditorController: ObservableObject {
    weak var textView: PagesTextView?

    @Published var blockKind: WechatBlockKind = .paragraph
    @Published var fontId: WechatFontId = .pingfang
    @Published var fontSize: CGFloat = 16
    @Published var isBold: Bool = false
    @Published var isItalic: Bool = false
    @Published var isUnderline: Bool = false
    @Published var isStrike: Bool = false
    @Published var textColor: Color = Color(nsColor: WechatMarkdownCodec.defaultInk)
    @Published var bgColor: Color = .clear
    @Published var alignment: NSTextAlignment = .left
    @Published var lineSpacing: CGFloat = 10
    @Published var paragraphSpacing: CGFloat = 14
    @Published var formatPainterActive: Bool = false
    @Published var formatPainterLocked: Bool = false
    @Published var hasTextSelection: Bool = false
    @Published var showSlashMenu: Bool = false
    @Published var isInTable: Bool = false
    @Published var wordCount: Int = 0
    @Published var activeHeadingLocation = -1
    @Published var documentStyles: [String: DocumentParagraphStyle] = [:]
    @Published var selectedStyleID = ""
    @Published var canStyleParagraph = false
    @Published var headings: [OutlineHeading] = []
    @Published var isDirty: Bool = false
    @Published var canUndo: Bool = false
    @Published var canRedo: Bool = false
    @Published var engineStatus: String = "TextKit 2 原生引擎"
    @Published var activeBlockGutterY: CGFloat? = nil
    @Published var activeBlockIsComponent: Bool = false
    @Published var activeBlockKind: WechatBlockKind = .paragraph
    @Published var betweenBlocksInsertY: CGFloat? = nil
    @Published var betweenBlocksInsertIndex: Int? = nil
    @Published var isDraggingBlock: Bool = false
    @Published var dragDropIndicatorY: CGFloat? = nil
    @Published var dragCursorY: CGFloat = 0
    @Published var dragSourcePreviewText: String = ""

    private var dragSourceBlockIndex: Int? = nil
    private var dragDropTargetIndex: Int? = nil

    var isGutterPopoverOpen: Bool = false
    var hoveredBlockLocation: Int? = nil
    var activeTheme: WechatRenderTheme = .default
    var onContentChange: (() -> Void)?
    var onUploadImageData: ((Data, String) -> Void)?
    var onUploadImageRow: ((String, String, [(Data, String)]) -> Void)?
    var onSpacingChange: ((CGFloat, CGFloat) -> Void)?
    var onWebCommand: ((String) -> Void)?
    var webBridge: WebCanvasBridge?
    private var webSelectedText: String = ""
    private var activeArticleId: String = ""
    private var activeAssets: [String] = []
    private var activeWebOptions: [String: Any] = [:]
    private var suppressSync = false
    private var copiedInlineFormat: [NSAttributedString.Key: Any]?
    private var pendingMarkdown: String?
    private var pendingImageResolver: ((String) -> NSImage?)?

    func attachWebBridge(_ bridge: WebCanvasBridge) {
        let existingMd = pendingMarkdown ?? (textView != nil ? exportMarkdown() : nil)
        webBridge = bridge
        textView = nil
        engineStatus = "微信所见即所得画布"
        if let md = existingMd {
            pendingMarkdown = nil
            pendingImageResolver = nil
            bridge.loadDocument(
                markdown: md,
                articleId: activeArticleId,
                assets: activeAssets,
                options: activeWebOptions,
                resetHistory: true
            )
        }
    }

    func detachWebBridge() {
        if let wb = webBridge {
            pendingMarkdown = wb.latestMarkdown
        }
        webBridge = nil
    }

    func updateWebAssets(articleId: String, assets: [String]) {
        activeArticleId = articleId
        activeAssets = assets
        webBridge?.updateAssets(articleId: articleId, assets: assets)
    }

    func handleWebContentChanged(markdown: String, wordCount: Int, canUndo: Bool, canRedo: Bool) {
        self.wordCount = wordCount
        if self.canUndo != canUndo { self.canUndo = canUndo }
        if self.canRedo != canRedo { self.canRedo = canRedo }
        isDirty = true
        onContentChange?()
    }

    func handleWebSelectionChanged(_ dict: [String: Any]) {
        let selected = dict["namedStyle"] as? String ?? ""
        if selected != selectedStyleID { selectedStyleID = selected }
        let eligible = dict["bodySelection"] as? Bool ?? false
        if eligible != canStyleParagraph { canStyleParagraph = eligible }
        if let kindStr = dict["blockKind"] as? String, let kind = WechatBlockKind(rawValue: kindStr) {
            blockKind = kind
        }
        if let fid = dict["fontId"] as? String, let wf = WechatFontId(rawValue: fid) {
            fontId = wf
        }
        if let sz = dict["fontSize"] as? Double, sz > 0 {
            fontSize = CGFloat(sz)
        } else if let sz = dict["fontSize"] as? Int, sz > 0 {
            fontSize = CGFloat(sz)
        }
        isBold = (dict["isBold"] as? Bool) ?? false
        isItalic = (dict["isItalic"] as? Bool) ?? false
        isUnderline = (dict["isUnderline"] as? Bool) ?? false
        isStrike = (dict["isStrike"] as? Bool) ?? false
        if let hex = dict["textColor"] as? String, let c = NSColor(wxHex: hex) {
            textColor = Color(nsColor: c)
        } else {
            textColor = Color(nsColor: activeTheme.ink)
        }
        if let hex = dict["bgColor"] as? String, let c = NSColor(wxHex: hex) {
            bgColor = Color(nsColor: c)
        } else {
            bgColor = .clear
        }
        if let alignStr = dict["alignment"] as? String {
            switch alignStr {
            case "center": alignment = .center
            case "right": alignment = .right
            case "justify": alignment = .justified
            default: alignment = .left
            }
        }
        hasTextSelection = (dict["hasSelection"] as? Bool) ?? false
        webSelectedText = (dict["selectedText"] as? String) ?? ""
        if let u = dict["canUndo"] as? Bool, canUndo != u { canUndo = u }
        if let r = dict["canRedo"] as? Bool, canRedo != r { canRedo = r }
    }

    func attachTextView(_ tv: PagesTextView) {
        textView = tv
        tv.textContainerInset = NSSize(width: activeTheme.horizontalInset, height: 24)
        if let md = pendingMarkdown {
            let resolver = pendingImageResolver
            pendingMarkdown = nil
            pendingImageResolver = nil
            loadMarkdown(md, theme: activeTheme, resolveImage: resolver)
        }
    }

    func detachTextView() {
        textView = nil
    }

    func loadMarkdown(
        _ markdown: String,
        theme: WechatRenderTheme? = nil,
        articleId: String? = nil,
        assets: [String]? = nil,
        webOptions: [String: Any]? = nil,
        resetHistory: Bool = true,
        resolveImage: ((String) -> NSImage?)? = nil
    ) {
        if let theme {
            activeTheme = theme
            lineSpacing = theme.lineSpacing
            paragraphSpacing = theme.paragraphSpacing
        }
        if let articleId { activeArticleId = articleId }
        if let assets { activeAssets = assets }
        if let webOptions { activeWebOptions = webOptions }

        if let wb = webBridge {
            wb.loadDocument(
                markdown: markdown,
                articleId: activeArticleId,
                assets: activeAssets,
                options: activeWebOptions,
                resetHistory: resetHistory
            )
            wordCount = markdown.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || ($0.value >= 0x4E00 && $0.value <= 0x9FFF) }.count
            isDirty = false
            formatPainterActive = false
            formatPainterLocked = false
            if resetHistory {
                canUndo = false
                canRedo = false
            }
            return
        }

        guard let tv = textView else {
            pendingMarkdown = markdown
            pendingImageResolver = resolveImage
            return
        }
        suppressSync = true
        tv.textContainerInset = NSSize(width: activeTheme.horizontalInset, height: 24)
        let attr = WechatMarkdownCodec.decode(
            markdown: markdown,
            theme: activeTheme,
            resolveImage: resolveImage
        )
        tv.textStorage?.setAttributedString(attr)
        tv.renumberAllLists()
        tv.setSelectedRange(NSRange(location: 0, length: 0))
        if let storage = tv.textStorage, storage.length > 0 {
            tv.typingAttributes = storage.attributes(at: 0, effectiveRange: nil)
        } else {
            tv.typingAttributes = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
        }
        tv.needsDisplay = true
        tv.undoManager?.removeAllActions()
        suppressSync = false
        isDirty = false
        formatPainterActive = false
        formatPainterLocked = false
        showSlashMenu = false
        copiedInlineFormat = nil
        refreshStats()
        syncSelectionState()
        refreshUndoState()
    }

    /// Re-renders the entire live canvas immediately when user changes theme, brand accent color, global font, layout, or spacing.
    func restyleDocument(
        theme: WechatRenderTheme,
        webOptions: [String: Any]? = nil,
        resolveImage: ((String) -> NSImage?)? = nil
    ) {
        let wasDirty = isDirty
        let currentMd = exportMarkdown()
        let savedSel = textView?.selectedRange() ?? NSRange(location: 0, length: 0)
        activeTheme = theme
        lineSpacing = theme.lineSpacing
        paragraphSpacing = theme.paragraphSpacing
        if let webOptions { activeWebOptions = webOptions }

        if let wb = webBridge {
            wb.restyle(options: activeWebOptions)
            isDirty = wasDirty
            return
        }

        guard let tv = textView else {
            pendingMarkdown = currentMd
            pendingImageResolver = resolveImage
            return
        }
        suppressSync = true
        tv.textContainerInset = NSSize(width: theme.horizontalInset, height: 24)
        let attr = WechatMarkdownCodec.decode(markdown: currentMd, theme: theme, resolveImage: resolveImage)
        tv.textStorage?.setAttributedString(attr)
        tv.renumberAllLists()
        tv.typingAttributes = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: theme)
        let maxLen = tv.textStorage?.length ?? 0
        let safeLoc = min(savedSel.location, maxLen)
        let safeLen = min(savedSel.length, max(0, maxLen - safeLoc))
        tv.setSelectedRange(NSRange(location: safeLoc, length: safeLen))
        suppressSync = false
        isDirty = wasDirty
        refreshStats()
        syncSelectionState()
    }

    func updateImage(src: String, image: NSImage) {
        if webBridge != nil {
            // Web canvas loads images directly via local HTTP and already receives full assets on load/upload.
            return
        }
        guard let tv = textView, let storage = tv.textStorage, storage.length > 0 else { return }
        let scaled = WechatMarkdownCodec.scaledImage(image, maxWidth: 600)
        var changed = false
        suppressSync = true
        storage.beginEditing()
        storage.enumerateAttributes(in: NSRange(location: 0, length: storage.length)) { attrs, range, _ in
            if let attrSrc = attrs[.wxImageSrc] as? String, attrSrc == src,
               let attachment = attrs[.attachment] as? NSTextAttachment {
                attachment.image = scaled
                attachment.bounds = CGRect(origin: .zero, size: scaled.size)
                storage.edited(.editedAttributes, range: range, changeInLength: 0)
                changed = true
            }
        }
        storage.endEditing()
        suppressSync = false
        if changed {
            if let tlm = tv.textLayoutManager, let tcm = tlm.textContentManager {
                tlm.invalidateLayout(for: tcm.documentRange)
            }
            tv.needsDisplay = true
        }
    }

    func exportMarkdown() -> String {
        if let wb = webBridge {
            return wb.latestMarkdown
        }
        guard let storage = textView?.textStorage else {
            return pendingMarkdown ?? ""
        }
        return WechatMarkdownCodec.encode(attributed: storage, theme: activeTheme)
    }

    @discardableResult
    func flushPendingWebSync() async -> String {
        if let wb = webBridge {
            return await wb.syncMarkdownNow()
        }
        return exportMarkdown()
    }

    func notifyTextChanged() {
        guard !suppressSync else { return }
        isDirty = true
        refreshStats()
        refreshUndoState()
        onContentChange?()
    }

    func refreshUndoState() {
        let um = textView?.undoManager
        let nextUndo = um?.canUndo ?? false
        let nextRedo = um?.canRedo ?? false
        if canUndo != nextUndo { canUndo = nextUndo }
        if canRedo != nextRedo { canRedo = nextRedo }
    }

    func undo() {
        if let wb = webBridge {
            wb.undo()
            return
        }
        guard let tv = textView, let um = tv.undoManager, um.canUndo else { return }
        tv.window?.makeFirstResponder(tv)
        um.undo()
        tv.renumberAllLists()
        tv.needsDisplay = true
        refreshStats()
        syncSelectionState()
        refreshUndoState()
        onContentChange?()
    }

    func redo() {
        if let wb = webBridge {
            wb.redo()
            return
        }
        guard let tv = textView, let um = tv.undoManager, um.canRedo else { return }
        tv.window?.makeFirstResponder(tv)
        um.redo()
        tv.renumberAllLists()
        tv.needsDisplay = true
        refreshStats()
        syncSelectionState()
        refreshUndoState()
        onContentChange?()
    }

    func refreshStats() {
        guard let tv = textView, let storage = tv.textStorage else { return }
        let str = storage.string
        let count = str.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || ($0.value >= 0x4E00 && $0.value <= 0x9FFF) }.count
        wordCount = count

        var found: [OutlineHeading] = []
        let ns = str as NSString
        var loc = 0
        var idx = 0
        while loc < ns.length {
            let pr = ns.paragraphRange(for: NSRange(location: loc, length: 0))
            if pr.length > 0 {
                let kindStr = storage.attribute(.wxBlockKind, at: pr.location, effectiveRange: nil) as? String
                let compId = storage.attribute(.wxComponentId, at: pr.location, effectiveRange: nil) as? String
                let level: Int?
                if let compId, WechatMarkdownCodec.titleComponents.contains(compId) {
                    level = 2
                } else {
                    switch kindStr {
                    case WechatBlockKind.h1.rawValue: level = 1
                    case WechatBlockKind.h2.rawValue: level = 2
                    case WechatBlockKind.h3.rawValue: level = 3
                    default: level = nil
                    }
                }
                if let level {
                    let title = ns.substring(with: pr).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !title.isEmpty {
                        found.append(OutlineHeading(id: idx, level: level, text: title, location: pr.location))
                        idx += 1
                    }
                }
            }
            loc = pr.location + pr.length
        }
        headings = found
    }

    func scrollTo(location: Int) {
        if let wb = webBridge {
            wb.scrollToPos(location)
            return
        }
        guard let tv = textView else { return }
        let safeLoc = min(location, tv.string.utf16.count)
        let range = NSRange(location: safeLoc, length: 0)
        tv.setSelectedRange(range)
        tv.scrollRangeToVisible(range)
        tv.window?.makeFirstResponder(tv)
    }

    func openFindBar() {
        if let wb = webBridge {
            wb.openFind()
            return
        }
        guard let tv = textView else { return }
        tv.window?.makeFirstResponder(tv)
        let item = NSMenuItem()
        item.tag = Int(NSTextFinder.Action.showFindInterface.rawValue)
        tv.performFindPanelAction(item)
    }

    func selectedText() -> String {
        if webBridge != nil {
            return webSelectedText
        }
        guard let tv = textView, let storage = tv.textStorage else { return "" }
        let sel = tv.selectedRange()
        guard sel.length > 0, sel.location + sel.length <= storage.length else { return "" }
        return (storage.string as NSString).substring(with: sel)
    }

    func insertStyledLink(label: String, url: String) {
        if let wb = webBridge {
            wb.setLink(href: url, label: label)
            return
        }
        guard let tv = textView, let storage = tv.textStorage, let parsed = URL(string: url) else { return }
        let sel = tv.selectedRange()
        var attrs = tv.typingAttributes
        attrs[.link] = parsed
        attrs[.foregroundColor] = activeTheme.accent
        attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
        let attrStr = NSAttributedString(string: label, attributes: attrs)
        if tv.shouldChangeText(in: sel, replacementString: label) {
            storage.replaceCharacters(in: sel, with: attrStr)
            tv.setSelectedRange(NSRange(location: sel.location + attrStr.length, length: 0))
            tv.typingAttributes = WechatMarkdownCodec.baseAttributes(kind: blockKind, theme: activeTheme)
            tv.didChangeText()
            notifyTextChanged()
            syncSelectionState()
        }
    }

    func syncSelectionState() {
        guard let tv = textView else { return }
        let sel = tv.selectedRange()
        let attrs: [NSAttributedString.Key: Any]
        if let storage = tv.textStorage, storage.length > 0 {
            let probe = sel.location < storage.length ? sel.location : max(0, storage.length - 1)
            attrs = sel.length > 0 ? storage.attributes(at: probe, effectiveRange: nil) : tv.typingAttributes
        } else {
            attrs = tv.typingAttributes
        }

        if let kindStr = attrs[.wxBlockKind] as? String, let kind = WechatBlockKind(rawValue: kindStr) {
            blockKind = kind
        } else {
            blockKind = .paragraph
        }
        if let font = attrs[.font] as? NSFont {
            fontSize = font.pointSize
            if (attrs[.wxInlineCode] as? Bool) == true || (attrs[.wxCodeBlock] as? Bool) == true {
                fontId = .mono
            } else if let explicitId = (attrs[.wxExplicitFont] as? String) ?? (attrs[.wxFontId] as? String),
                      let parsed = WechatFontId(rawValue: explicitId) {
                fontId = parsed
            } else {
                fontId = WechatFontId.detect(from: font)
            }
            let traits = NSFontManager.shared.traits(of: font)
            isBold = traits.contains(.boldFontMask) || ((attrs[.wxBold] as? Bool) == true)
            isItalic = traits.contains(.italicFontMask) || ((attrs[.wxItalic] as? Bool) == true)
        }
        isUnderline = ((attrs[.underlineStyle] as? Int) ?? 0) != 0
        isStrike = ((attrs[.strikethroughStyle] as? Int) ?? 0) != 0
        if let fg = attrs[.foregroundColor] as? NSColor {
            textColor = Color(nsColor: fg)
        }
        if let bg = attrs[.backgroundColor] as? NSColor {
            bgColor = Color(nsColor: bg)
        } else {
            bgColor = .clear
        }
        if let ps = attrs[.paragraphStyle] as? NSParagraphStyle {
            alignment = ps.alignment
        }
        hasTextSelection = sel.length > 0
        isInTable = (attrs[.wxTableRow] as? Bool) == true
        updateGutterPosition()
    }

    // MARK: - Atomic Block Detection & Left Gutter Position

    func atomicBlocks(in storage: NSTextStorage) -> [(range: NSRange, isComponent: Bool)] {
        let ns = storage.string as NSString
        guard ns.length > 0 else { return [] }
        var paras: [(range: NSRange, compGroup: String?, isCode: Bool, isTable: Bool)] = []
        var loc = 0
        while loc < ns.length {
            let pr = ns.paragraphRange(for: NSRange(location: loc, length: 0))
            guard pr.length > 0 else { break }
            let compGroup = storage.attribute(.wxComponentGroup, at: pr.location, effectiveRange: nil) as? String
            let isCode = (storage.attribute(.wxCodeBlock, at: pr.location, effectiveRange: nil) as? Bool) == true
            let isTable = (storage.attribute(.wxTableRow, at: pr.location, effectiveRange: nil) as? Bool) == true
            paras.append((pr, compGroup, isCode, isTable))
            loc = pr.location + pr.length
        }
        var blocks: [(range: NSRange, isComponent: Bool)] = []
        var i = 0
        while i < paras.count {
            let start = paras[i].range.location
            var end = start + paras[i].range.length
            let g = paras[i].compGroup
            let code = paras[i].isCode
            let table = paras[i].isTable
            var j = i + 1
            if let g {
                while j < paras.count && paras[j].compGroup == g {
                    end = paras[j].range.location + paras[j].range.length
                    j += 1
                }
                blocks.append((NSRange(location: start, length: end - start), true))
            } else if code {
                while j < paras.count && paras[j].isCode {
                    end = paras[j].range.location + paras[j].range.length
                    j += 1
                }
                blocks.append((NSRange(location: start, length: end - start), true))
            } else if table {
                while j < paras.count && paras[j].isTable {
                    end = paras[j].range.location + paras[j].range.length
                    j += 1
                }
                blocks.append((NSRange(location: start, length: end - start), true))
            } else {
                blocks.append((NSRange(location: start, length: end - start), false))
            }
            i = j
        }
        return blocks
    }

    private func targetBlockIndex(in blocks: [(range: NSRange, isComponent: Bool)], storageLength: Int) -> Int? {
        guard !blocks.isEmpty else { return nil }
        let rawProbe = hoveredBlockLocation ?? (textView?.selectedRange().location ?? 0)
        let probe = min(max(0, rawProbe), max(0, storageLength - 1))
        return blocks.firstIndex(where: { probe >= $0.range.location && probe < $0.range.location + $0.range.length }) ?? blocks.count - 1
    }

    func updateGutterPosition() {
        guard let tv = textView,
              let scrollView = tv.enclosingScrollView,
              let storage = tv.textStorage,
              let tlm = tv.textLayoutManager,
              let tcs = tlm.textContentManager as? NSTextContentStorage else {
            activeBlockGutterY = nil
            return
        }
        if storage.length == 0 {
            activeBlockIsComponent = false
            let y = scrollView.convert(NSPoint(x: 0, y: tv.textContainerOrigin.y + 12), from: tv).y
            activeBlockGutterY = (y >= 6 && y <= scrollView.bounds.height - 6) ? y : nil
            return
        }
        let blocks = atomicBlocks(in: storage)
        guard let idx = targetBlockIndex(in: blocks, storageLength: storage.length) else {
            activeBlockGutterY = nil
            return
        }
        let block = blocks[idx]
        activeBlockIsComponent = block.isComponent
        if block.range.location < storage.length,
           let kindStr = storage.attribute(.wxBlockKind, at: block.range.location, effectiveRange: nil) as? String,
           let parsedKind = WechatBlockKind(rawValue: kindStr) {
            activeBlockKind = parsedKind
        } else {
            activeBlockKind = .paragraph
        }
        guard let targetLoc = tcs.location(tcs.documentRange.location, offsetBy: block.range.location) else {
            activeBlockGutterY = nil
            return
        }
        tlm.ensureLayout(for: NSTextRange(location: targetLoc))
        guard let fragment = tlm.textLayoutFragment(for: targetLoc) else {
            activeBlockGutterY = nil
            return
        }
        let origin = tv.textContainerOrigin
        let rawFrame = fragment.layoutFragmentFrame.offsetBy(dx: origin.x, dy: origin.y)
        let lineMidY: CGFloat
        if let firstLine = fragment.textLineFragments.first {
            lineMidY = rawFrame.minY + firstLine.typographicBounds.midY
        } else {
            lineMidY = rawFrame.minY + min(14, rawFrame.height / 2)
        }
        let yInScroll = scrollView.convert(NSPoint(x: 0, y: lineMidY), from: tv).y
        if yInScroll >= 6 && yInScroll <= scrollView.bounds.height - 6 {
            activeBlockGutterY = yInScroll
        } else {
            activeBlockGutterY = nil
        }
    }

    // MARK: - Drag-and-Drop Atomic Block Reordering

    private func blockBoundsInScrollView(for blockRange: NSRange) -> (minY: CGFloat, maxY: CGFloat)? {
        guard let tv = textView,
              let scrollView = tv.enclosingScrollView,
              let storage = tv.textStorage,
              let tlm = tv.textLayoutManager,
              let tcs = tlm.textContentManager as? NSTextContentStorage,
              blockRange.location < storage.length else { return nil }
        let startOff = blockRange.location
        var endOff = min(storage.length - 1, max(startOff, blockRange.location + blockRange.length - 1))
        let ns = storage.string as NSString
        if endOff > startOff && ns.character(at: endOff) == 10 {
            endOff -= 1
        }
        guard let startLoc = tcs.location(tcs.documentRange.location, offsetBy: startOff),
              let endLoc = tcs.location(tcs.documentRange.location, offsetBy: endOff) else { return nil }
        tlm.ensureLayout(for: NSTextRange(location: startLoc))
        tlm.ensureLayout(for: NSTextRange(location: endLoc))
        guard let startFrag = tlm.textLayoutFragment(for: startLoc),
              let endFrag = tlm.textLayoutFragment(for: endLoc) else { return nil }
        let origin = tv.textContainerOrigin
        let topTV: CGFloat
        if let firstLine = startFrag.textLineFragments.first {
            topTV = startFrag.layoutFragmentFrame.minY + firstLine.typographicBounds.minY + origin.y
        } else {
            topTV = startFrag.layoutFragmentFrame.minY + origin.y
        }
        let bottomTV: CGFloat
        if let lastLine = endFrag.textLineFragments.last {
            bottomTV = endFrag.layoutFragmentFrame.minY + lastLine.typographicBounds.maxY + origin.y
        } else {
            bottomTV = endFrag.layoutFragmentFrame.maxY + origin.y
        }
        let y1 = scrollView.convert(NSPoint(x: 0, y: topTV), from: tv).y
        let y2 = scrollView.convert(NSPoint(x: 0, y: bottomTV), from: tv).y
        return (min(y1, y2), max(y1, y2))
    }

    func updateHoverState(mouseYInScroll: CGFloat, textViewPoint: NSPoint) {
        guard !isDraggingBlock, !isGutterPopoverOpen,
              let tv = textView, let storage = tv.textStorage,
              let scrollView = tv.enclosingScrollView, storage.length > 0 else { return }
        let blocks = atomicBlocks(in: storage)
        guard !blocks.isEmpty else { return }

        let boundsList: [(idx: Int, range: NSRange, minY: CGFloat, maxY: CGFloat)] = blocks.enumerated().compactMap { i, b in
            guard let bd = blockBoundsInScrollView(for: b.range) else { return nil }
            return (i, b.range, bd.minY, bd.maxY)
        }

        // 1. Check if pointer sits in the gap between two consecutive blocks
        if boundsList.count >= 2 {
            for i in 0..<(boundsList.count - 1) {
                let upper = boundsList[i]
                let lower = boundsList[i + 1]
                let gapHeight = lower.minY - upper.maxY
                let zoneTop = upper.maxY - (gapHeight < 8 ? 2 : 0)
                let zoneBottom = lower.minY + (gapHeight < 8 ? 2 : 0)
                if mouseYInScroll >= zoneTop && mouseYInScroll <= zoneBottom {
                    let midY = (upper.maxY + lower.minY) / 2.0
                    if midY >= 8 && midY <= scrollView.bounds.height - 8 {
                        betweenBlocksInsertIndex = lower.idx
                        betweenBlocksInsertY = midY
                        return
                    }
                }
            }
        }

        // 2. Otherwise hover over the block containing the pointer
        if betweenBlocksInsertY != nil {
            betweenBlocksInsertY = nil
            betweenBlocksInsertIndex = nil
        }
        if let matched = boundsList.first(where: { mouseYInScroll >= $0.minY - 2 && mouseYInScroll <= $0.maxY + 2 }) {
            if hoveredBlockLocation != matched.range.location {
                hoveredBlockLocation = matched.range.location
                updateGutterPosition()
            }
            return
        }
        let charIdx = tv.characterIndexForInsertion(at: textViewPoint)
        if charIdx != NSNotFound {
            let clamped = min(charIdx, max(0, storage.length - 1))
            let pr = (storage.string as NSString).paragraphRange(for: NSRange(location: clamped, length: 0))
            if hoveredBlockLocation != pr.location {
                hoveredBlockLocation = pr.location
                updateGutterPosition()
            }
        }
    }

    func beginBlockDrag(at yInCanvas: CGFloat) {
        guard let tv = textView, let storage = tv.textStorage, storage.length > 0 else { return }
        let blocks = atomicBlocks(in: storage)
        guard blocks.count >= 2,
              let idx = targetBlockIndex(in: blocks, storageLength: storage.length) else { return }
        dragSourceBlockIndex = idx
        dragDropTargetIndex = idx
        dragCursorY = yInCanvas
        let block = blocks[idx]
        let rawText = (storage.string as NSString).substring(with: block.range)
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if block.isComponent {
            dragSourcePreviewText = rawText.isEmpty ? "组件块" : "组件 · \(String(rawText.prefix(16)))"
        } else {
            dragSourcePreviewText = rawText.isEmpty ? "当前段落" : String(rawText.prefix(18))
        }
        isDraggingBlock = true
        tv.window?.invalidateCursorRects(for: tv)
        updateBlockDrag(yInCanvas: yInCanvas)
    }

    func updateBlockDrag(yInCanvas: CGFloat) {
        guard isDraggingBlock,
              let sourceIdx = dragSourceBlockIndex,
              let tv = textView,
              let storage = tv.textStorage,
              let scrollView = tv.enclosingScrollView else { return }
        dragCursorY = yInCanvas
        let blocks = atomicBlocks(in: storage)
        guard !blocks.isEmpty else { return }

        var bestSlot = blocks.count
        var bestY: CGFloat = scrollView.bounds.height - 16
        var lastMaxY: CGFloat = 16

        for (i, b) in blocks.enumerated() {
            guard let bounds = blockBoundsInScrollView(for: b.range) else { continue }
            let midY = (bounds.minY + bounds.maxY) / 2.0
            lastMaxY = bounds.maxY
            if yInCanvas < midY {
                bestSlot = i
                bestY = max(6, bounds.minY - 2)
                break
            }
        }
        if bestSlot == blocks.count {
            bestY = min(scrollView.bounds.height - 12, lastMaxY + 2)
        }

        dragDropTargetIndex = bestSlot
        if bestSlot == sourceIdx || bestSlot == sourceIdx + 1 {
            dragDropIndicatorY = nil
        } else {
            dragDropIndicatorY = bestY
        }
    }

    func endBlockDrag(commit: Bool) {
        let src = dragSourceBlockIndex
        let dst = dragDropTargetIndex
        isDraggingBlock = false
        if let tv = textView {
            tv.window?.invalidateCursorRects(for: tv)
        }
        dragSourceBlockIndex = nil
        dragDropTargetIndex = nil
        dragDropIndicatorY = nil
        dragSourcePreviewText = ""
        if commit, let src, let dst {
            moveBlock(from: src, toInsertionIndex: dst)
        } else {
            updateGutterPosition()
        }
    }

    func moveBlock(from sourceIdx: Int, toInsertionIndex targetIdx: Int) {
        guard let tv = textView, let storage = tv.textStorage, storage.length > 0 else { return }
        let blocks = atomicBlocks(in: storage)
        guard sourceIdx >= 0, sourceIdx < blocks.count,
              targetIdx >= 0, targetIdx <= blocks.count,
              targetIdx != sourceIdx, targetIdx != sourceIdx + 1 else { return }

        func stripTrailingNL(_ attr: NSAttributedString) -> NSAttributedString {
            guard attr.length > 0, (attr.string as NSString).character(at: attr.length - 1) == 10 else { return attr }
            return attr.attributedSubstring(from: NSRange(location: 0, length: attr.length - 1))
        }

        var parts = blocks.map { stripTrailingNL(storage.attributedSubstring(from: $0.range)) }
        let hadTrailingNL = (storage.string as NSString).character(at: storage.length - 1) == 10
        let moving = parts.remove(at: sourceIdx)
        let adjustedTarget = targetIdx > sourceIdx ? targetIdx - 1 : targetIdx
        let safeTarget = max(0, min(parts.count, adjustedTarget))
        parts.insert(moving, at: safeTarget)

        let nlAttrs = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
        let rebuilt = NSMutableAttributedString()
        var newCaretLoc = 0
        for (i, part) in parts.enumerated() {
            if i == safeTarget {
                newCaretLoc = rebuilt.length
            }
            rebuilt.append(part)
            if i < parts.count - 1 || hadTrailingNL {
                rebuilt.append(NSAttributedString(string: "\n", attributes: nlAttrs))
            }
        }

        let fullRange = NSRange(location: 0, length: storage.length)
        storage.beginEditing()
        storage.replaceCharacters(in: fullRange, with: rebuilt)
        storage.endEditing()
        hoveredBlockLocation = nil
        tv.setSelectedRange(NSRange(location: min(newCaretLoc, storage.length), length: 0))
        tv.renumberAllLists()
        tv.didChangeText()
        tv.needsDisplay = true
        notifyTextChanged()
        syncSelectionState()
    }

    // MARK: - Visual Table Row/Column Manipulation

    private func currentTableContext() -> (fullRange: NSRange, rows: [[String]], sepRowIdx: Int, currentRowIdx: Int, currentColIdx: Int)? {
        guard let tv = textView, let storage = tv.textStorage, storage.length > 0 else { return nil }
        let ns = storage.string as NSString
        let sel = tv.selectedRange()
        let curPara = ns.paragraphRange(for: NSRange(location: min(sel.location, max(0, storage.length - 1)), length: 0))
        guard curPara.location < storage.length,
              (storage.attribute(.wxTableRow, at: curPara.location, effectiveRange: nil) as? Bool) == true else {
            return nil
        }
        var paraRanges: [NSRange] = []
        var loc = 0
        while loc < ns.length {
            let pr = ns.paragraphRange(for: NSRange(location: loc, length: 0))
            guard pr.length > 0 else { break }
            let isRow = (storage.attribute(.wxTableRow, at: pr.location, effectiveRange: nil) as? Bool) == true
            if isRow {
                paraRanges.append(pr)
            } else if !paraRanges.isEmpty {
                if paraRanges.contains(where: { $0.location == curPara.location }) { break }
                paraRanges.removeAll()
            }
            loc = pr.location + pr.length
        }
        guard let curIdx = paraRanges.firstIndex(where: { $0.location == curPara.location }), !paraRanges.isEmpty else { return nil }
        let firstStart = paraRanges.first!.location
        let lastEnd = paraRanges.last!.location + paraRanges.last!.length
        let fullRange = NSRange(location: firstStart, length: lastEnd - firstStart)
        let rawLines = paraRanges.map { ns.substring(with: $0).trimmingCharacters(in: .newlines) }
        let rows = rawLines.map { Self.parseTableCells($0) }
        let sepIdx = rows.firstIndex(where: { r in !r.isEmpty && r.allSatisfy { $0.range(of: #"^:?-{2,}:?$"#, options: .regularExpression) != nil } }) ?? (rows.count > 1 ? 1 : -1)
        let offsetInLine = max(0, sel.location - curPara.location)
        let linePrefix = (rawLines[curIdx] as NSString).substring(to: min(offsetInLine, (rawLines[curIdx] as NSString).length))
        let pipes = linePrefix.filter { $0 == "|" }.count
        let colCount = max(1, rows.first?.count ?? 1)
        let colIdx = max(0, min(colCount - 1, max(0, pipes - 1)))
        return (fullRange, rows, sepIdx, curIdx, colIdx)
    }

    private static func parseTableCells(_ line: String) -> [String] {
        var s = line.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("|") { s.removeFirst() }
        if s.hasSuffix("|") { s.removeLast() }
        return s.split(separator: "|", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
    }

    private func replaceTable(range: NSRange, rows: [[String]]) {
        guard let tv = textView, let storage = tv.textStorage else { return }
        let hadTrailingNL = range.location + range.length <= storage.length && range.length > 0 && (storage.string as NSString).character(at: range.location + range.length - 1) == 10
        let ps = NSMutableParagraphStyle()
        ps.lineSpacing = 6
        ps.paragraphSpacing = 4
        let attrs: [NSAttributedString.Key: Any] = [
            .font: WechatFontId.mono.nsFont(size: 13.5),
            .foregroundColor: activeTheme.ink,
            .paragraphStyle: ps,
            .wxTableRow: true,
            .wxBlockKind: WechatBlockKind.paragraph.rawValue
        ]
        let text = rows.map { "| " + $0.joined(separator: " | ") + " |" }.joined(separator: "\n") + (hadTrailingNL ? "\n" : "")
        let replacement = NSAttributedString(string: text, attributes: attrs)
        storage.beginEditing()
        storage.replaceCharacters(in: range, with: replacement)
        storage.endEditing()
        tv.setSelectedRange(NSRange(location: min(range.location + 2, storage.length), length: 0))
        tv.didChangeText()
        tv.needsDisplay = true
        notifyTextChanged()
        syncSelectionState()
    }

    func tableAddRow(above: Bool) {
        guard var ctx = currentTableContext() else { return }
        let cols = max(1, ctx.rows.first?.count ?? 2)
        let newRow = Array(repeating: "内容", count: cols)
        var insertAt = above ? ctx.currentRowIdx : ctx.currentRowIdx + 1
        if ctx.sepRowIdx >= 0 && insertAt <= ctx.sepRowIdx {
            insertAt = ctx.sepRowIdx + 1
        }
        ctx.rows.insert(newRow, at: min(insertAt, ctx.rows.count))
        replaceTable(range: ctx.fullRange, rows: ctx.rows)
    }

    func tableDeleteRow() {
        guard var ctx = currentTableContext() else { return }
        let dataRowCount = ctx.rows.count - (ctx.sepRowIdx >= 0 ? 2 : 1)
        guard dataRowCount > 1, ctx.currentRowIdx != 0, ctx.currentRowIdx != ctx.sepRowIdx else { return }
        ctx.rows.remove(at: ctx.currentRowIdx)
        replaceTable(range: ctx.fullRange, rows: ctx.rows)
    }

    func tableAddColumn() {
        guard var ctx = currentTableContext() else { return }
        let insertCol = ctx.currentColIdx + 1
        for r in 0..<ctx.rows.count {
            let cell = r == 0 ? "新列" : (r == ctx.sepRowIdx ? "---" : "内容")
            let pos = min(insertCol, ctx.rows[r].count)
            ctx.rows[r].insert(cell, at: pos)
        }
        replaceTable(range: ctx.fullRange, rows: ctx.rows)
    }

    func tableDeleteColumn() {
        guard var ctx = currentTableContext() else { return }
        let cols = ctx.rows.first?.count ?? 0
        guard cols > 1 else { return }
        for r in 0..<ctx.rows.count {
            if ctx.currentColIdx < ctx.rows[r].count {
                ctx.rows[r].remove(at: ctx.currentColIdx)
            }
        }
        replaceTable(range: ctx.fullRange, rows: ctx.rows)
    }

    func tableSetColumnAlignment(_ mode: String) {
        guard var ctx = currentTableContext(), ctx.sepRowIdx >= 0, ctx.sepRowIdx < ctx.rows.count else { return }
        let token = mode == "center" ? ":---:" : mode == "right" ? "---:" : "---"
        if ctx.currentColIdx < ctx.rows[ctx.sepRowIdx].count {
            ctx.rows[ctx.sepRowIdx][ctx.currentColIdx] = token
        }
        replaceTable(range: ctx.fullRange, rows: ctx.rows)
    }

    // MARK: - Format Painter & Clear Formatting

    func toggleFormatPainter(locked: Bool = false) {
        if let wb = webBridge {
            wb.exec(locked ? "painter:lock" : "painter")
            return
        }
        if formatPainterActive && !locked {
            formatPainterActive = false
            formatPainterLocked = false
            copiedInlineFormat = nil
            return
        }
        if formatPainterActive && formatPainterLocked && locked {
            formatPainterActive = false
            formatPainterLocked = false
            copiedInlineFormat = nil
            return
        }
        copyInlineFormatSnapshot()
        formatPainterActive = copiedInlineFormat != nil
        formatPainterLocked = locked && formatPainterActive
    }

    func copyInlineFormatSnapshot() {
        if let wb = webBridge {
            wb.copyFormat()
            return
        }
        guard let tv = textView else { return }
        let sel = tv.selectedRange()
        let source: [NSAttributedString.Key: Any]
        if let storage = tv.textStorage, storage.length > 0 {
            let probe = sel.location < storage.length ? sel.location : max(0, storage.length - 1)
            source = sel.length > 0 ? storage.attributes(at: probe, effectiveRange: nil) : tv.typingAttributes
        } else {
            source = tv.typingAttributes
        }
        let keys: [NSAttributedString.Key: Any].Keys? = nil
        _ = keys
        let copyKeys: [NSAttributedString.Key] = [
            .font, .foregroundColor, .backgroundColor,
            .underlineStyle, .strikethroughStyle,
            .wxFontId, .wxExplicitFont, .wxExplicitSize, .wxExplicitColor, .wxExplicitBg,
            .wxBold, .wxItalic
        ]
        var snapshot: [NSAttributedString.Key: Any] = [:]
        for k in copyKeys {
            if let v = source[k] { snapshot[k] = v }
        }
        copiedInlineFormat = snapshot
    }

    func pasteCopiedFormat() {
        if let wb = webBridge {
            wb.pasteFormat()
            return
        }
        guard let copied = copiedInlineFormat, let tv = textView else { return }
        let clearKeys: [NSAttributedString.Key] = [
            .backgroundColor, .underlineStyle, .strikethroughStyle,
            .wxExplicitFont, .wxExplicitSize, .wxExplicitColor, .wxExplicitBg, .wxBold, .wxItalic
        ]
        tv.applyInlineAttributes { attrs in
            for k in clearKeys { attrs[k] = nil }
            for (k, v) in copied { attrs[k] = v }
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func applyFormatPainterIfActive() {
        guard formatPainterActive, let copied = copiedInlineFormat, let tv = textView else { return }
        let sel = tv.selectedRange()
        guard sel.length > 0 else { return }
        let clearKeys: [NSAttributedString.Key] = [
            .backgroundColor, .underlineStyle, .strikethroughStyle,
            .wxExplicitFont, .wxExplicitSize, .wxExplicitColor, .wxExplicitBg, .wxBold, .wxItalic
        ]
        tv.applyInlineAttributes { attrs in
            for k in clearKeys { attrs[k] = nil }
            for (k, v) in copied { attrs[k] = v }
        }
        if !formatPainterLocked {
            formatPainterActive = false
            copiedInlineFormat = nil
        }
        notifyTextChanged()
    }

    func cancelInteractiveModes() {
        if let wb = webBridge {
            wb.exec("stopPainter")
        }
        if showSlashMenu { showSlashMenu = false }
        if formatPainterActive {
            formatPainterActive = false
            formatPainterLocked = false
            copiedInlineFormat = nil
        }
    }

    func captureCurrentStylePreset(name: String) -> CustomStylePreset {
        let nsText = NSColor(textColor)
        let nsBg = bgColor == .clear ? nil : NSColor(bgColor)
        return CustomStylePreset(
            id: "pr-\(Int(Date().timeIntervalSince1970 * 1000))",
            name: name,
            font: fontId.rawValue,
            size: Int(round(fontSize)),
            color: nsText.wxHexString,
            bg: nsBg?.wxHexString,
            bold: isBold,
            italic: isItalic,
            underline: isUnderline,
            strike: isStrike
        )
    }

    func applyCustomPreset(_ preset: CustomStylePreset) {
        if let wb = webBridge {
            wb.applyCustomPreset(preset)
            return
        }
        guard let tv = textView else { return }
        let wf = preset.font.flatMap(WechatFontId.init(rawValue:)) ?? fontId
        let sz = CGFloat(preset.size ?? Int(round(fontSize)))
        let b = preset.bold ?? false
        let it = preset.italic ?? false
        let u = preset.underline ?? false
        let s = preset.strike ?? false
        let fg = preset.color.flatMap { NSColor(wxHex: $0) }
        let bg = preset.bg.flatMap { NSColor(wxHex: $0) }
        tv.applyInlineAttributes { attrs in
            attrs[.font] = wf.nsFont(size: sz, bold: b, italic: it)
            attrs[.wxFontId] = wf.rawValue
            attrs[.wxExplicitFont] = wf.rawValue
            attrs[.wxExplicitSize] = Int(round(sz))
            attrs[.wxBold] = b ? true : nil
            attrs[.wxItalic] = it ? true : nil
            attrs[.underlineStyle] = u ? NSUnderlineStyle.single.rawValue : nil
            attrs[.strikethroughStyle] = s ? NSUnderlineStyle.single.rawValue : nil
            if let fg {
                attrs[.foregroundColor] = fg
                attrs[.wxExplicitColor] = fg.wxHexString
            }
            if let bg {
                attrs[.backgroundColor] = bg
                attrs[.wxExplicitBg] = bg.wxHexString
            } else {
                attrs[.backgroundColor] = nil
                attrs[.wxExplicitBg] = nil
            }
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func moveCurrentParagraph(up: Bool) {
        if let wb = webBridge {
            wb.moveBlock(up: up)
            return
        }
        guard let tv = textView, let storage = tv.textStorage, storage.length > 0 else { return }
        let ns = storage.string as NSString
        let blocks = atomicBlocks(in: storage)
        guard blocks.count >= 2,
              let curIdx = targetBlockIndex(in: blocks, storageLength: storage.length) else { return }
        let targetIdx = up ? curIdx - 1 : curIdx + 1
        guard targetIdx >= 0 && targetIdx < blocks.count else { return }

        func stripTrailingNL(_ attr: NSAttributedString) -> NSAttributedString {
            guard attr.length > 0, (attr.string as NSString).character(at: attr.length - 1) == 10 else { return attr }
            return attr.attributedSubstring(from: NSRange(location: 0, length: attr.length - 1))
        }

        let firstIdx = min(curIdx, targetIdx)
        let secondIdx = max(curIdx, targetIdx)
        let r1 = blocks[firstIdx].range
        let r2 = blocks[secondIdx].range
        let combinedRange = NSRange(location: r1.location, length: (r2.location + r2.length) - r1.location)
        let hadTrailingNL = (r2.location + r2.length <= ns.length) && ns.character(at: r2.location + r2.length - 1) == 10

        let p1 = stripTrailingNL(storage.attributedSubstring(from: r1))
        let p2 = stripTrailingNL(storage.attributedSubstring(from: r2))
        let nlAttrs = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
        let rebuilt = NSMutableAttributedString()
        rebuilt.append(p2)
        rebuilt.append(NSAttributedString(string: "\n", attributes: nlAttrs))
        rebuilt.append(p1)
        if hadTrailingNL {
            rebuilt.append(NSAttributedString(string: "\n", attributes: nlAttrs))
        }

        storage.beginEditing()
        storage.replaceCharacters(in: combinedRange, with: rebuilt)
        storage.endEditing()
        let newLoc = up ? combinedRange.location : combinedRange.location + p2.length + 1
        hoveredBlockLocation = nil
        tv.setSelectedRange(NSRange(location: min(newLoc, storage.length), length: 0))
        tv.renumberAllLists()
        tv.didChangeText()
        tv.needsDisplay = true
        notifyTextChanged()
        syncSelectionState()
    }

    func duplicateCurrentBlock() {
        if let wb = webBridge {
            wb.duplicateBlock()
            return
        }
        guard let tv = textView, let storage = tv.textStorage, storage.length > 0 else { return }
        let ns = storage.string as NSString
        let blocks = atomicBlocks(in: storage)
        guard let curIdx = targetBlockIndex(in: blocks, storageLength: storage.length) else { return }
        let blockRange = blocks[curIdx].range
        let hadTrailingNL = (blockRange.location + blockRange.length <= ns.length) && ns.character(at: blockRange.location + blockRange.length - 1) == 10
        let copyAttr = NSMutableAttributedString(attributedString: storage.attributedSubstring(from: blockRange))
        if hadTrailingNL && copyAttr.length > 0 {
            copyAttr.deleteCharacters(in: NSRange(location: copyAttr.length - 1, length: 1))
        }
        // Give duplicated component cards a fresh group UUID so they remain independent blocks
        if copyAttr.length > 0, (copyAttr.attribute(.wxComponentGroup, at: 0, effectiveRange: nil) as? String) != nil {
            copyAttr.addAttribute(.wxComponentGroup, value: UUID().uuidString, range: NSRange(location: 0, length: copyAttr.length))
        }
        let nlAttrs = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
        let insertAt = blockRange.location + blockRange.length
        let insertion = NSMutableAttributedString()
        if !hadTrailingNL {
            insertion.append(NSAttributedString(string: "\n", attributes: nlAttrs))
        }
        insertion.append(copyAttr)
        if hadTrailingNL {
            insertion.append(NSAttributedString(string: "\n", attributes: nlAttrs))
        }
        storage.beginEditing()
        storage.replaceCharacters(in: NSRange(location: insertAt, length: 0), with: insertion)
        storage.endEditing()
        let newLoc = min(insertAt + (hadTrailingNL ? 0 : 1), storage.length)
        hoveredBlockLocation = nil
        tv.setSelectedRange(NSRange(location: newLoc, length: 0))
        tv.renumberAllLists()
        tv.didChangeText()
        tv.needsDisplay = true
        notifyTextChanged()
        syncSelectionState()
    }

    func deleteCurrentBlock() {
        if let wb = webBridge {
            wb.deleteBlock()
            return
        }
        guard let tv = textView, let storage = tv.textStorage, storage.length > 0 else { return }
        let ns = storage.string as NSString
        let blocks = atomicBlocks(in: storage)
        guard let curIdx = targetBlockIndex(in: blocks, storageLength: storage.length) else { return }
        var removeRange = blocks[curIdx].range
        let isLast = (removeRange.location + removeRange.length >= ns.length)
        if isLast && removeRange.location > 0 && ns.character(at: removeRange.location - 1) == 10 {
            removeRange.location -= 1
            removeRange.length += 1
        }
        if tv.shouldChangeText(in: removeRange, replacementString: "") {
            storage.replaceCharacters(in: removeRange, with: "")
            let nextLoc = min(removeRange.location, storage.length)
            hoveredBlockLocation = nil
            tv.setSelectedRange(NSRange(location: nextLoc, length: 0))
            if storage.length == 0 {
                tv.typingAttributes = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
            } else if nextLoc < storage.length {
                tv.typingAttributes = storage.attributes(at: nextLoc, effectiveRange: nil)
            }
            tv.renumberAllLists()
            tv.didChangeText()
            tv.needsDisplay = true
            notifyTextChanged()
            syncSelectionState()
        }
    }

    func applyBlockKindToTarget(_ kind: WechatBlockKind) {
        guard let tv = textView, let storage = tv.textStorage else { return }
        if let hover = hoveredBlockLocation, hover <= storage.length {
            tv.setSelectedRange(NSRange(location: hover, length: 0))
        }
        hoveredBlockLocation = nil
        applyBlockKind(kind)
        tv.window?.makeFirstResponder(tv)
    }

    /// Row-gutter '+' action: formatting styles modify the current row in-place; structural components insert below (or replace if current line is empty).
    func applyOrInsertFromRowGutter(_ cmd: String) {
        guard let tv = textView, let storage = tv.textStorage else { return }
        let blocks = atomicBlocks(in: storage)
        let targetIdx = targetBlockIndex(in: blocks, storageLength: storage.length)
        let isComp = targetIdx.map { blocks[$0].isComponent } ?? false

        let kindMap: [String: WechatBlockKind] = [
            "paragraph": .paragraph,
            "h1": .h1,
            "h2": .h2,
            "h3": .h3,
            "quote": .quote,
            "bullet": .bulletList,
            "ordered": .orderedList
        ]
        if let targetKind = kindMap[cmd] {
            if !isComp {
                applyBlockKindToTarget(targetKind)
                return
            }
            insertBelowCurrentBlock(cmd)
            return
        }

        // Structural / component commands: if current line is empty, replace it in-place; otherwise insert below
        if let idx = targetIdx, !isComp {
            let range = blocks[idx].range
            let text = (storage.string as NSString).substring(with: range).trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                tv.setSelectedRange(NSRange(location: range.location, length: 0))
                hoveredBlockLocation = nil
                executeSlashCommand(cmd)
                return
            }
        }
        insertBelowCurrentBlock(cmd)
    }

    /// Between-lines '+' action: inserts a fresh block precisely at the gap before `insertionIndex`.
    func insertAtBlockBoundary(_ cmd: String, insertionIndex: Int) {
        guard let tv = textView, let storage = tv.textStorage else { return }
        let blocks = atomicBlocks(in: storage)
        let safeIdx = max(0, min(blocks.count, insertionIndex))
        let insertAt: Int
        if safeIdx < blocks.count {
            insertAt = blocks[safeIdx].range.location
        } else {
            insertAt = storage.length
        }
        let base = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
        let ns = storage.string as NSString
        let needsLeadingNL = insertAt > 0 && ns.character(at: insertAt - 1) != 10
        let needsTrailingNL = insertAt < storage.length
        let nl = NSAttributedString(string: "\n", attributes: base)

        storage.beginEditing()
        var caretLoc = insertAt
        if needsLeadingNL {
            storage.replaceCharacters(in: NSRange(location: insertAt, length: 0), with: nl)
            caretLoc += 1
        }
        if needsTrailingNL || cmd == "paragraph" {
            storage.replaceCharacters(in: NSRange(location: caretLoc, length: 0), with: nl)
        }
        storage.endEditing()

        hoveredBlockLocation = nil
        betweenBlocksInsertY = nil
        betweenBlocksInsertIndex = nil
        tv.setSelectedRange(NSRange(location: min(caretLoc, storage.length), length: 0))
        tv.typingAttributes = base
        if cmd != "paragraph" {
            executeSlashCommand(cmd)
        } else {
            tv.didChangeText()
            tv.needsDisplay = true
            notifyTextChanged()
            syncSelectionState()
        }
        tv.window?.makeFirstResponder(tv)
    }

    func insertBelowCurrentBlock(_ cmd: String) {
        guard let tv = textView, let storage = tv.textStorage else { return }
        let blocks = atomicBlocks(in: storage)
        let insertIdx: Int
        if let curIdx = targetBlockIndex(in: blocks, storageLength: storage.length) {
            insertIdx = curIdx + 1
        } else {
            insertIdx = blocks.count
        }
        insertAtBlockBoundary(cmd, insertionIndex: insertIdx)
    }

    func executeSlashCommand(_ cmd: String) {
        showSlashMenu = false
        guard let tv = textView, let storage = tv.textStorage else { return }
        let sel = tv.selectedRange()
        if sel.location > 0 && sel.location <= storage.length {
            let ns = storage.string as NSString
            let prevRange = NSRange(location: sel.location - 1, length: 1)
            if ns.substring(with: prevRange) == "/" {
                storage.beginEditing()
                storage.replaceCharacters(in: prevRange, with: "")
                storage.endEditing()
                tv.setSelectedRange(NSRange(location: sel.location - 1, length: 0))
            }
        }
        switch cmd {
        case "h1": applyBlockKind(.h1)
        case "h2": applyBlockKind(.h2)
        case "h3": applyBlockKind(.h3)
        case "quote": applyBlockKind(.quote)
        case "bullet": applyBlockKind(.bulletList)
        case "ordered": applyBlockKind(.orderedList)
        case "divider": insertMarkdownSnippet("---")
        case "table": insertMarkdownSnippet("| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |")
        case "code": insertMarkdownSnippet("```\n代码示例\n```")
        case "quotecard": insertMarkdownSnippet(":::quote\n在这里写下核心金句。\n---\n观点出处\n:::")
        case "notice": insertMarkdownSnippet(":::notice\n重点提示\n---\n补充一条关键结论或避坑提醒。\n:::")
        case "card": insertMarkdownSnippet(":::card\n要点卡片\n---\n用简洁条目总结本节核心内容。\n:::")
        default: break
        }
        tv.window?.makeFirstResponder(tv)
    }

    func clearFormatting() {
        if let wb = webBridge {
            wb.exec("clearFormat")
            return
        }
        guard let tv = textView else { return }
        let base = WechatMarkdownCodec.baseAttributes(kind: blockKind, theme: activeTheme)
        tv.applyInlineAttributes { attrs in
            attrs[.font] = base[.font]
            attrs[.foregroundColor] = base[.foregroundColor]
            attrs[.backgroundColor] = nil
            attrs[.underlineStyle] = nil
            attrs[.strikethroughStyle] = nil
            attrs[.link] = nil
            attrs[.wxInlineCode] = nil
            attrs[.wxFontId] = self.activeTheme.bodyFont.rawValue
            attrs[.wxExplicitSize] = nil
            attrs[.wxExplicitColor] = nil
            attrs[.wxExplicitBg] = nil
            attrs[.wxBold] = nil
            attrs[.wxItalic] = nil
        }
        syncSelectionState()
        notifyTextChanged()
    }

    // MARK: - Insert Image & WeChat Component Snippets

    func insertInlineImage(image: NSImage, src: String, caption: String = "") {
        if let wb = webBridge {
            wb.insertImage(src)
            return
        }
        guard let tv = textView, let storage = tv.textStorage else { return }
        tv.window?.makeFirstResponder(tv)
        let rawSel = tv.selectedRange()
        let safeLoc = min(rawSel.location, storage.length)
        let safeLen = min(rawSel.length, max(0, storage.length - safeLoc))
        let sel = NSRange(location: safeLoc, length: safeLen)
        let base = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
        let block = NSMutableAttributedString()
        if sel.location > 0 && sel.location <= storage.length {
            let prevChar = (storage.string as NSString).character(at: sel.location - 1)
            if prevChar != 10 {
                block.append(NSAttributedString(string: "\n", attributes: base))
            }
        }
        block.append(WechatMarkdownCodec.makeImageAttachment(image: image, src: src, caption: caption))
        block.append(NSAttributedString(string: "\n", attributes: base))

        storage.beginEditing()
        storage.replaceCharacters(in: sel, with: block)
        storage.endEditing()
        let newLoc = min(sel.location + block.length, storage.length)
        tv.setSelectedRange(NSRange(location: newLoc, length: 0))
        tv.typingAttributes = base
        tv.didChangeText()
        tv.scrollRangeToVisible(NSRange(location: newLoc, length: 0))
        tv.needsDisplay = true
        notifyTextChanged()
        syncSelectionState()
    }

    func insertMarkdownSnippet(_ markdown: String, resolveImage: ((String) -> NSImage?)? = nil) {
        if let wb = webBridge {
            wb.insertMarkdown(markdown)
            return
        }
        guard let tv = textView, let storage = tv.textStorage else { return }
        var sel = tv.selectedRange()
        // If caret is inside an existing component block, snap insertion after the whole block so we never split a component in half
        if sel.length == 0 && storage.length > 0 {
            let blocks = atomicBlocks(in: storage)
            let probe = min(sel.location, max(0, storage.length - 1))
            if let hit = blocks.first(where: { $0.isComponent && probe >= $0.range.location && probe < $0.range.location + $0.range.length }) {
                sel = NSRange(location: hit.range.location + hit.range.length, length: 0)
            }
        }
        let base = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: activeTheme)
        let decoded = WechatMarkdownCodec.decode(markdown: markdown, theme: activeTheme, resolveImage: resolveImage)
        let block = NSMutableAttributedString()
        if sel.location > 0 && sel.location <= storage.length {
            let prevChar = (storage.string as NSString).character(at: sel.location - 1)
            if prevChar != 10 {
                block.append(NSAttributedString(string: "\n", attributes: base))
            }
        }
        block.append(decoded)
        block.append(NSAttributedString(string: "\n", attributes: base))

        if tv.shouldChangeText(in: sel, replacementString: block.string) {
            storage.replaceCharacters(in: sel, with: block)
            tv.setSelectedRange(NSRange(location: sel.location + block.length, length: 0))
            tv.typingAttributes = base
            tv.didChangeText()
            tv.renumberAllLists()
            notifyTextChanged()
            syncSelectionState()
            tv.window?.makeFirstResponder(tv)
        }
    }

    // MARK: - Formatting Actions

    func applyBlockKind(_ kind: WechatBlockKind) {
        if let wb = webBridge {
            let style: String
            switch kind {
            case .h1: style = "h1"
            case .h2: style = "h2"
            case .h3: style = "h3"
            case .quote: style = "quote"
            case .orderedList: style = "ol"
            case .bulletList: style = "ul"
            case .paragraph: style = "paragraph"
            }
            wb.applyParagraphStyle(style)
            return
        }
        guard let tv = textView else { return }
        tv.applyBlockKind(kind, theme: activeTheme)
        tv.needsDisplay = true
        syncSelectionState()
        notifyTextChanged()
    }

    func applyFont(_ wf: WechatFontId) {
        fontId = wf
        if let wb = webBridge {
            wb.exec("font:\(wf.rawValue)")
            return
        }
        guard let tv = textView else { return }
        tv.applyInlineAttributes { attrs in
            let currentFont = (attrs[.font] as? NSFont) ?? wf.nsFont(size: self.fontSize)
            let traits = NSFontManager.shared.traits(of: currentFont)
            attrs[.font] = wf.nsFont(
                size: currentFont.pointSize,
                bold: traits.contains(.boldFontMask),
                italic: traits.contains(.italicFontMask)
            )
            attrs[.wxFontId] = wf.rawValue
            attrs[.wxExplicitFont] = wf.rawValue
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func applyFontSize(_ size: CGFloat) {
        let clamped = max(12, min(36, size))
        fontSize = clamped
        if let wb = webBridge {
            wb.exec("size:\(Int(round(clamped)))")
            return
        }
        guard let tv = textView else { return }
        tv.applyInlineAttributes { attrs in
            let currentFont = (attrs[.font] as? NSFont) ?? self.fontId.nsFont(size: clamped)
            attrs[.font] = NSFontManager.shared.convert(currentFont, toSize: clamped)
            attrs[.wxExplicitSize] = Int(round(clamped))
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func stepFontSize(_ delta: CGFloat) {
        let steps: [CGFloat] = [12, 14, 16, 18, 20, 22, 24, 28, 32, 36]
        if delta > 0 {
            let next = steps.first(where: { $0 > fontSize }) ?? steps.last!
            applyFontSize(next)
        } else {
            let prev = steps.last(where: { $0 < fontSize }) ?? steps.first!
            applyFontSize(prev)
        }
    }

    func toggleBold() {
        if let wb = webBridge {
            wb.exec("bold")
            return
        }
        guard let tv = textView else { return }
        let target = !isBold
        tv.applyInlineAttributes { attrs in
            let currentFont = (attrs[.font] as? NSFont) ?? self.fontId.nsFont(size: self.fontSize)
            let wf = WechatFontId.detect(from: currentFont)
            let isIt = NSFontManager.shared.traits(of: currentFont).contains(.italicFontMask)
            attrs[.font] = wf.nsFont(size: currentFont.pointSize, bold: target, italic: isIt)
            attrs[.wxBold] = target ? true : nil
            if target && attrs[.wxExplicitColor] == nil {
                attrs[.foregroundColor] = self.activeTheme.accent
            } else if !target && attrs[.wxExplicitColor] == nil {
                attrs[.foregroundColor] = self.activeTheme.ink
            }
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func toggleItalic() {
        if let wb = webBridge {
            wb.exec("italic")
            return
        }
        guard let tv = textView else { return }
        let target = !isItalic
        tv.applyInlineAttributes { attrs in
            let currentFont = (attrs[.font] as? NSFont) ?? self.fontId.nsFont(size: self.fontSize)
            let wf = WechatFontId.detect(from: currentFont)
            let isB = NSFontManager.shared.traits(of: currentFont).contains(.boldFontMask)
            attrs[.font] = wf.nsFont(size: currentFont.pointSize, bold: isB, italic: target)
            attrs[.wxItalic] = target ? true : nil
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func toggleUnderline() {
        if let wb = webBridge {
            wb.exec("underline")
            return
        }
        guard let tv = textView else { return }
        let target = !isUnderline
        tv.applyInlineAttributes { attrs in
            attrs[.underlineStyle] = target ? NSUnderlineStyle.single.rawValue : nil
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func toggleStrike() {
        if let wb = webBridge {
            wb.exec("strike")
            return
        }
        guard let tv = textView else { return }
        let target = !isStrike
        tv.applyInlineAttributes { attrs in
            attrs[.strikethroughStyle] = target ? NSUnderlineStyle.single.rawValue : nil
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func applyTextColor(_ color: Color) {
        applyTextColor(native: NSColor(color))
    }

    func applyTextColor(native nsColor: NSColor) {
        if let wb = webBridge {
            if let hex = nsColor.wxHexString {
                wb.exec("color:\(hex)")
            }
            return
        }
        guard let tv = textView else { return }
        tv.applyInlineAttributes { attrs in
            attrs[.foregroundColor] = nsColor
            attrs[.wxExplicitColor] = nsColor.wxHexString
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func applyBgColor(_ color: Color?) {
        applyBgColor(native: color.map(NSColor.init))
    }

    func applyBgColor(native color: NSColor?) {
        if let wb = webBridge {
            if let color, let hex = color.wxHexString {
                wb.exec("bg:\(hex)")
            } else if color == nil {
                wb.exec("bg:default")
            }
            return
        }
        guard let tv = textView else { return }
        tv.applyInlineAttributes { attrs in
            if let color {
                attrs[.backgroundColor] = color
                attrs[.wxExplicitBg] = color.wxHexString
            } else {
                attrs[.backgroundColor] = nil
                attrs[.wxExplicitBg] = nil
            }
        }
        syncSelectionState()
        notifyTextChanged()
    }

    func applyAlignment(_ align: NSTextAlignment) {
        alignment = align
        if let wb = webBridge {
            let dir: String
            switch align {
            case .center: dir = "center"
            case .right: dir = "right"
            case .justified: dir = "justify"
            default: dir = "left"
            }
            wb.exec("align:\(dir)")
            return
        }
        guard let tv = textView, let storage = tv.textStorage else { return }
        let ns = storage.string as NSString
        let paraRange = ns.paragraphRange(for: tv.selectedRange())
        storage.beginEditing()
        storage.enumerateAttribute(.paragraphStyle, in: paraRange) { value, range, _ in
            let ps = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle
                ?? WechatMarkdownCodec.paragraphStyle(kind: self.blockKind, theme: self.activeTheme)
            ps.alignment = align
            storage.addAttribute(.paragraphStyle, value: ps, range: range)
        }
        storage.endEditing()
        if let ps = (tv.typingAttributes[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle {
            ps.alignment = align
            tv.typingAttributes[.paragraphStyle] = ps
        }
        notifyTextChanged()
    }

    func applyLineSpacing(_ spacing: CGFloat) {
        lineSpacing = spacing
        activeTheme.lineSpacing = spacing
        if webBridge != nil {
            onSpacingChange?(lineSpacing, paragraphSpacing)
            return
        }
        guard let tv = textView, let storage = tv.textStorage else { return }
        let fullRange = NSRange(location: 0, length: storage.length)
        if fullRange.length > 0 {
            storage.beginEditing()
            storage.enumerateAttribute(.paragraphStyle, in: fullRange) { value, range, _ in
                let ps = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle ?? NSMutableParagraphStyle()
                ps.lineHeightMultiple = 1.0
                ps.lineSpacing = spacing
                storage.addAttribute(.paragraphStyle, value: ps, range: range)
            }
            storage.endEditing()
        }
        if let ps = (tv.typingAttributes[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle {
            ps.lineHeightMultiple = 1.0
            ps.lineSpacing = spacing
            tv.typingAttributes[.paragraphStyle] = ps
        }
        tv.needsDisplay = true
        onSpacingChange?(lineSpacing, paragraphSpacing)
    }

    func applyParagraphSpacing(_ spacing: CGFloat) {
        paragraphSpacing = spacing
        activeTheme.paragraphSpacing = spacing
        if webBridge != nil {
            onSpacingChange?(lineSpacing, paragraphSpacing)
            return
        }
        guard let tv = textView, let storage = tv.textStorage else { return }
        let fullRange = NSRange(location: 0, length: storage.length)
        if fullRange.length > 0 {
            storage.beginEditing()
            storage.enumerateAttribute(.paragraphStyle, in: fullRange) { value, range, _ in
                let kindStr = storage.attribute(.wxBlockKind, at: range.location, effectiveRange: nil) as? String
                let kind = kindStr.flatMap(WechatBlockKind.init(rawValue:)) ?? .paragraph
                let ps = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle ?? NSMutableParagraphStyle()
                ps.paragraphSpacing = (kind == .orderedList || kind == .bulletList) ? max(4, spacing * 0.45) : spacing
                storage.addAttribute(.paragraphStyle, value: ps, range: range)
            }
            storage.endEditing()
        }
        if let ps = (tv.typingAttributes[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle {
            ps.paragraphSpacing = spacing
            tv.typingAttributes[.paragraphStyle] = ps
        }
        tv.needsDisplay = true
        onSpacingChange?(lineSpacing, paragraphSpacing)
    }
}

final class PagesTextView: NSTextView {
    weak var controller: EditorController?

    /// Native TextKit 2 block-level background & decoration renderer.
    /// Draws real 8-theme H2 borders/bars/boxes, quote vertical bars, unified component cards, code blocks, and tables.
    override func drawBackground(in rect: NSRect) {
        super.drawBackground(in: rect)
        guard let storage = textStorage, storage.length > 0,
              let tlm = textLayoutManager,
              let tcs = tlm.textContentManager as? NSTextContentStorage else { return }

        let theme = controller?.activeTheme ?? .default
        let origin = textContainerOrigin
        let colX = origin.x
        let colW = max(120, bounds.width - colX * 2)

        struct CompBox {
            var id: String
            var fullRect: NSRect
            var headRect: NSRect?
            var bodyRect: NSRect?
            var lineRects: [NSRect]
        }
        var compBoxes: [String: CompBox] = [:]
        var compOrder: [String] = []
        var codeRects: [NSRect] = []
        var tableRects: [NSRect] = []
        var quoteRects: [NSRect] = []
        var h2Rects: [NSRect] = []

        tlm.enumerateTextLayoutFragments(from: tlm.documentRange.location, options: [.ensuresLayout]) { fragment in
            let rawFrame = fragment.layoutFragmentFrame.offsetBy(dx: origin.x, dy: origin.y)
            if rawFrame.minY > rect.maxY + 240 { return false }
            if rawFrame.maxY < rect.minY - 240 { return true }

            let offset = tcs.offset(from: tcs.documentRange.location, to: fragment.rangeInElement.location)
            guard offset >= 0 && offset < storage.length else { return true }
            let attrs = storage.attributes(at: offset, effectiveRange: nil)

            // Tighten rect vertically to visual text line bounds (excluding trailing paragraphSpacing)
            let lineUnion: NSRect
            if let first = fragment.textLineFragments.first, let last = fragment.textLineFragments.last {
                let top = rawFrame.minY + first.typographicBounds.minY
                let bottom = rawFrame.minY + last.typographicBounds.maxY
                lineUnion = NSRect(x: colX, y: top, width: colW, height: max(16, bottom - top))
            } else {
                lineUnion = NSRect(x: colX, y: rawFrame.minY, width: colW, height: max(16, rawFrame.height))
            }

            if let compId = attrs[.wxComponentId] as? String,
               let groupId = attrs[.wxComponentGroup] as? String {
                let part = (attrs[.wxComponentPart] as? String) ?? "line"
                if var existing = compBoxes[groupId] {
                    existing.fullRect = existing.fullRect.union(lineUnion)
                    existing.lineRects.append(lineUnion)
                    if part == "head" {
                        existing.headRect = existing.headRect?.union(lineUnion) ?? lineUnion
                    } else if part == "body" {
                        existing.bodyRect = existing.bodyRect?.union(lineUnion) ?? lineUnion
                    }
                    compBoxes[groupId] = existing
                } else {
                    compBoxes[groupId] = CompBox(
                        id: compId,
                        fullRect: lineUnion,
                        headRect: part == "head" ? lineUnion : nil,
                        bodyRect: part == "body" ? lineUnion : nil,
                        lineRects: [lineUnion]
                    )
                    compOrder.append(groupId)
                }
            } else if (attrs[.wxCodeBlock] as? Bool) == true {
                if let last = codeRects.last, abs(lineUnion.minY - last.maxY) < 28 {
                    codeRects[codeRects.count - 1] = last.union(lineUnion)
                } else {
                    codeRects.append(lineUnion)
                }
            } else if (attrs[.wxTableRow] as? Bool) == true {
                tableRects.append(lineUnion)
            } else if let kindStr = attrs[.wxBlockKind] as? String {
                if kindStr == WechatBlockKind.quote.rawValue {
                    quoteRects.append(lineUnion)
                } else if kindStr == WechatBlockKind.h2.rawValue {
                    h2Rects.append(lineUnion)
                }
            }
            return true
        }

        // 1. Draw H2 structural theme decorations (1:1 visual parity with lib/article.mjs 8 themes)
        for r in h2Rects {
            let box = r.insetBy(dx: 0, dy: -5)
            switch theme.templateId {
            case .html, .kazike, .garden:
                theme.accent.withAlphaComponent(0.78).setFill()
                NSBezierPath(roundedRect: NSRect(x: box.minX, y: box.minY + 3, width: 3.5, height: max(14, box.height - 6)), xRadius: 1.5, yRadius: 1.5).fill()
            case .editorial:
                theme.accent.withAlphaComponent(0.42).setFill()
                NSRect(x: box.minX, y: box.maxY + 2, width: box.width, height: 1.25).fill()
            case .brief:
                theme.tint.setFill()
                NSRect(x: box.minX, y: box.minY, width: box.width, height: box.height).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: box.width, height: 2.5).fill()
            case .tech:
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: 4, height: box.height).fill()
            case .amber:
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.maxY + 2, width: box.width, height: 2.25).fill()
            case .ink:
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY - 1, width: box.width, height: 1.25).fill()
                NSColor.separatorColor.setFill()
                NSRect(x: box.minX, y: box.maxY + 2, width: box.width, height: 1.0).fill()
            case .violet:
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 5, yRadius: 5).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: 3.5, height: box.height).fill()
            case .coral:
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.maxY - 2, width: box.width, height: 2.25).fill()
            }
        }

        // 2. Draw Quote vertical left bars
        let quoteBarColor = NSColor.wxDynamic(
            light: NSColor(wxHex: "#bbbfc5")!,
            dark: NSColor(srgbRed: 0.42, green: 0.45, blue: 0.50, alpha: 1.0)
        )
        for r in quoteRects {
            quoteBarColor.setFill()
            NSBezierPath(roundedRect: NSRect(x: r.minX + 2, y: r.minY + 1, width: 3, height: max(12, r.height - 2)), xRadius: 1.5, yRadius: 1.5).fill()
        }

        // 3. Draw Unified Code Blocks
        for r in codeRects {
            let box = r.insetBy(dx: 0, dy: -8)
            WechatMarkdownCodec.codeBg.setFill()
            NSBezierPath(roundedRect: box, xRadius: 7, yRadius: 7).fill()
            NSColor.separatorColor.withAlphaComponent(0.35).setStroke()
            let border = NSBezierPath(roundedRect: box, xRadius: 7, yRadius: 7)
            border.lineWidth = 0.75
            border.stroke()
        }

        // 4. Draw Table Rows
        for (idx, r) in tableRects.enumerated() {
            let box = r.insetBy(dx: 0, dy: -3)
            (idx == 0 ? theme.tint : theme.tint.withAlphaComponent(0.35)).setFill()
            NSRect(x: box.minX, y: box.minY, width: box.width, height: box.height).fill()
            theme.accent.withAlphaComponent(0.25).setFill()
            NSRect(x: box.minX, y: box.maxY - 0.75, width: box.width, height: 0.75).fill()
        }

        // 5. Draw Unified Component Cards / Titles (1:1 visual parity with lib/article.mjs, zero jagged inline stripes)
        for gid in compOrder {
            guard let comp = compBoxes[gid] else { continue }
            let box = comp.fullRect.insetBy(dx: 0, dy: -8)
            let id = comp.id

            if id == "bandtitle" {
                theme.accent.setFill()
                NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
            } else if id == "pilltitle" {
                let midY = box.midY
                theme.accent.withAlphaComponent(0.35).setFill()
                NSRect(x: box.minX, y: midY - 0.5, width: box.width, height: 1.25).fill()
                let pillW = min(box.width * 0.72, max(160, box.width * 0.48))
                let pillRect = NSRect(x: box.midX - pillW / 2, y: box.minY + 1, width: pillW, height: max(22, box.height - 2))
                theme.accent.setFill()
                NSBezierPath(roundedRect: pillRect, xRadius: pillRect.height / 2, yRadius: pillRect.height / 2).fill()
            } else if id == "gradienttitle" {
                NSGraphicsContext.saveGraphicsState()
                let clip = NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6)
                clip.addClip()
                let endColor = NSColor.textBackgroundColor.blended(withFraction: 0.06, of: theme.tint) ?? NSColor.textBackgroundColor
                let midColor = theme.tint.blended(withFraction: 0.42, of: endColor) ?? theme.tint
                if let gradient = NSGradient(colors: [theme.tint, midColor, endColor]) {
                    gradient.draw(in: box, angle: 0)
                } else {
                    theme.tint.setFill()
                    box.fill()
                }
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: 3.5, height: box.height).fill()
                NSGraphicsContext.restoreGraphicsState()
            } else if id == "stripetitle" {
                NSGraphicsContext.saveGraphicsState()
                let clip = NSBezierPath(roundedRect: box, xRadius: 5, yRadius: 5)
                clip.addClip()
                NSColor.textBackgroundColor.setFill()
                box.fill()
                let stripeColor = theme.accent.withAlphaComponent(0.14)
                stripeColor.setStroke()
                let stripePath = NSBezierPath()
                stripePath.lineWidth = 2.0
                let step: CGFloat = 9
                var x = box.minX - box.height
                while x < box.maxX + box.height {
                    stripePath.move(to: NSPoint(x: x, y: box.maxY))
                    stripePath.line(to: NSPoint(x: x + box.height, y: box.minY))
                    x += step
                }
                stripePath.stroke()
                NSGraphicsContext.restoreGraphicsState()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.maxY - 2, width: box.width, height: 2.25).fill()
            } else if id == "shadowtitle" {
                // Clean centered title with subtle offset tinted backdrop bar matching text-shadow feel
                let band = NSRect(x: box.midX - min(box.width * 0.42, 160), y: box.maxY - 8, width: min(box.width * 0.84, 320), height: 6)
                theme.tint.setFill()
                NSBezierPath(roundedRect: band, xRadius: 3, yRadius: 3).fill()
            } else if id == "motiontitle" {
                let lineY = box.maxY - 2
                theme.accent.withAlphaComponent(0.38).setFill()
                NSRect(x: box.minX, y: lineY, width: box.width, height: 1.5).fill()
                theme.accent.setFill()
                let dotRect = NSRect(x: box.minX + min(box.width * 0.28, 120), y: lineY - 2.5, width: 6.5, height: 6.5)
                NSBezierPath(ovalIn: dotRect).fill()
            } else if id == "verticaltitle" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 5, yRadius: 5).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: box.width, height: 3).fill()
            } else if id == "quiettitle" {
                theme.accent.withAlphaComponent(0.55).setFill()
                NSBezierPath(roundedRect: NSRect(x: box.minX + 14, y: box.minY + 1, width: 22, height: 2.25), xRadius: 1, yRadius: 1).fill()
            } else if id == "symboltitle" {
                let markerAttrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
                    .foregroundColor: theme.accent.withAlphaComponent(0.65)
                ]
                let sym = "◇" as NSString
                let sz = sym.size(withAttributes: markerAttrs)
                let symY = box.midY - sz.height / 2
                sym.draw(at: NSPoint(x: box.minX + 12, y: symY), withAttributes: markerAttrs)
                sym.draw(at: NSPoint(x: box.maxX - 12 - sz.width, y: symY), withAttributes: markerAttrs)
            } else if id == "numtitle" {
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.maxY - 1.5, width: box.width, height: 1.5).fill()
                NSBezierPath(roundedRect: NSRect(x: box.minX, y: box.minY + 6, width: 5, height: max(14, box.height - 14)), xRadius: 2.5, yRadius: 2.5).fill()
            } else if id == "linetitle" {
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: box.width, height: 2).fill()
                NSRect(x: box.minX, y: box.maxY - 1, width: box.width, height: 1).fill()
            } else if id == "frametitle" || id == "framecard" {
                NSColor.textBackgroundColor.setFill()
                NSBezierPath(roundedRect: box, xRadius: 4, yRadius: 4).fill()
                theme.accent.setStroke()
                let outer = NSBezierPath(roundedRect: box, xRadius: 4, yRadius: 4)
                outer.lineWidth = 1.5
                outer.stroke()
                let inner = NSBezierPath(roundedRect: box.insetBy(dx: 3.5, dy: 3.5), xRadius: 2, yRadius: 2)
                inner.lineWidth = 0.9
                theme.accent.withAlphaComponent(0.68).setStroke()
                inner.stroke()
            } else if id == "plaincard" {
                theme.accent.withAlphaComponent(0.75).setFill()
                NSRect(x: box.minX + 2, y: box.minY + 4, width: 1.5, height: max(12, box.height - 8)).fill()
            } else if id == "axiscard" {
                theme.accent.setFill()
                NSRect(x: box.minX + 3, y: box.minY + 4, width: 2.25, height: max(12, box.height - 8)).fill()
                NSBezierPath(ovalIn: NSRect(x: box.minX + 0.5, y: box.minY + 8, width: 7.25, height: 7.25)).fill()
            } else if id == "tintcard" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 16, yRadius: 16).fill()
            } else if id == "rulecard" {
                NSGraphicsContext.saveGraphicsState()
                let clip = NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6)
                clip.addClip()
                NSColor.textBackgroundColor.setFill()
                box.fill()
                theme.accent.withAlphaComponent(0.18).setFill()
                var y = box.minY + 26
                while y < box.maxY - 4 {
                    NSRect(x: box.minX + 8, y: y, width: box.width - 16, height: 1).fill()
                    y += 26
                }
                NSGraphicsContext.restoreGraphicsState()
                theme.accent.withAlphaComponent(0.22).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6)
                border.lineWidth = 0.75
                border.stroke()
            } else if id == "lettercard" {
                let paper = NSColor.wxDynamic(
                    light: NSColor(srgbRed: 1.0, green: 0.980, blue: 0.941, alpha: 1.0),
                    dark: NSColor(srgbRed: 0.19, green: 0.175, blue: 0.155, alpha: 1.0)
                )
                paper.setFill()
                NSBezierPath(roundedRect: box, xRadius: 4, yRadius: 4).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: box.width, height: 1.5).fill()
                NSRect(x: box.minX, y: box.minY + 3.5, width: box.width, height: 0.85).fill()
                NSRect(x: box.minX, y: box.maxY - 4.35, width: box.width, height: 0.85).fill()
                NSRect(x: box.minX, y: box.maxY - 1.5, width: box.width, height: 1.5).fill()
            } else if id == "bubblecard" {
                if let hr = comp.headRect {
                    let headBox = NSRect(x: box.minX, y: box.minY, width: min(box.width * 0.78, box.width - 28), height: (hr.maxY - box.minY) + 6)
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: headBox, xRadius: 12, yRadius: 12).fill()
                    let bodyTop = headBox.maxY + 6
                    if box.maxY > bodyTop + 6 {
                        let bodyBox = NSRect(x: box.minX + 20, y: bodyTop, width: max(80, box.width - 20), height: box.maxY - bodyTop)
                        let bubbleGray = NSColor.wxDynamic(
                            light: NSColor(srgbRed: 0.949, green: 0.949, blue: 0.953, alpha: 1.0),
                            dark: NSColor(srgbRed: 0.20, green: 0.205, blue: 0.22, alpha: 1.0)
                        )
                        bubbleGray.setFill()
                        NSBezierPath(roundedRect: bodyBox, xRadius: 12, yRadius: 12).fill()
                    }
                } else {
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: box, xRadius: 12, yRadius: 12).fill()
                }
            } else if id == "scrollcard" {
                NSColor.textBackgroundColor.setFill()
                NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8).fill()
                theme.accent.withAlphaComponent(0.8).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8)
                border.lineWidth = 1.0
                border.stroke()
            } else if id == "card" {
                NSColor.textBackgroundColor.setFill()
                NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9).fill()
                if let hr = comp.headRect {
                    let headBox = NSRect(x: box.minX, y: box.minY, width: box.width, height: (hr.maxY - box.minY) + 6)
                    theme.accent.setFill()
                    NSBezierPath(roundedRect: headBox, xRadius: 8, yRadius: 8).fill()
                }
                theme.accent.withAlphaComponent(0.75).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9)
                border.lineWidth = 1.0
                border.stroke()
            } else if id == "tagtitle" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: 5, height: box.height).fill()
            } else if id == "metrics" {
                // Draw each KPI metric as its own elevated rounded metric card
                for lr in comp.lineRects {
                    let card = lr.insetBy(dx: 0, dy: -5)
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: card, xRadius: 10, yRadius: 10).fill()
                    theme.accent.withAlphaComponent(0.22).setStroke()
                    let border = NSBezierPath(roundedRect: card, xRadius: 10, yRadius: 10)
                    border.lineWidth = 0.75
                    border.stroke()
                    theme.accent.setFill()
                    NSBezierPath(roundedRect: NSRect(x: card.minX + 5, y: card.minY + 6, width: 3, height: max(12, card.height - 12)), xRadius: 1.5, yRadius: 1.5).fill()
                }
            } else if id == "timeline" {
                let axisX = box.minX + 12
                if let first = comp.lineRects.first, let last = comp.lineRects.last {
                    theme.accent.withAlphaComponent(0.35).setFill()
                    NSRect(x: axisX - 0.85, y: first.midY, width: 1.7, height: max(2, last.midY - first.midY)).fill()
                }
                for lr in comp.lineRects {
                    let nodeBox = NSRect(x: axisX - 5, y: lr.midY - 5, width: 10, height: 10)
                    NSColor.textBackgroundColor.setFill()
                    NSBezierPath(ovalIn: nodeBox.insetBy(dx: -1.5, dy: -1.5)).fill()
                    theme.accent.setFill()
                    NSBezierPath(ovalIn: nodeBox).fill()
                }
            } else if id == "steps" {
                let badgeX = box.minX + 13
                if comp.lineRects.count >= 2, let first = comp.lineRects.first, let last = comp.lineRects.last {
                    let conn = NSBezierPath()
                    conn.move(to: NSPoint(x: badgeX, y: first.midY))
                    conn.line(to: NSPoint(x: badgeX, y: last.midY))
                    conn.lineWidth = 1.4
                    conn.setLineDash([3, 3], count: 2, phase: 0)
                    theme.accent.withAlphaComponent(0.4).setStroke()
                    conn.stroke()
                }
                let numAttrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: 11, weight: .bold),
                    .foregroundColor: NSColor.white
                ]
                for (idx, lr) in comp.lineRects.enumerated() {
                    let pill = NSRect(x: box.minX + 28, y: lr.minY - 4, width: max(60, box.width - 28), height: lr.height + 8)
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: pill, xRadius: 8, yRadius: 8).fill()
                    let circle = NSRect(x: badgeX - 10, y: lr.midY - 10, width: 20, height: 20)
                    theme.accent.setFill()
                    NSBezierPath(ovalIn: circle).fill()
                    let numStr = "\(idx + 1)" as NSString
                    let sz = numStr.size(withAttributes: numAttrs)
                    numStr.draw(at: NSPoint(x: circle.midX - sz.width / 2, y: circle.midY - sz.height / 2), withAttributes: numAttrs)
                }
            } else if id == "qa" {
                NSColor.textBackgroundColor.setFill()
                NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10).fill()
                theme.accent.withAlphaComponent(0.32).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10)
                border.lineWidth = 1.0
                border.stroke()
                if let hr = comp.headRect {
                    let qRect = NSRect(x: box.minX + 10, y: hr.minY + 1, width: 21, height: 21)
                    theme.accent.setFill()
                    NSBezierPath(roundedRect: qRect, xRadius: 5, yRadius: 5).fill()
                    let qAttrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12, weight: .bold), .foregroundColor: NSColor.white]
                    let qStr = "Q" as NSString
                    let qSz = qStr.size(withAttributes: qAttrs)
                    qStr.draw(at: NSPoint(x: qRect.midX - qSz.width / 2, y: qRect.midY - qSz.height / 2), withAttributes: qAttrs)

                    let sepY = hr.maxY + 6
                    let sep = NSBezierPath()
                    sep.move(to: NSPoint(x: box.minX + 12, y: sepY))
                    sep.line(to: NSPoint(x: box.maxX - 12, y: sepY))
                    sep.lineWidth = 0.8
                    sep.setLineDash([3, 3], count: 2, phase: 0)
                    theme.accent.withAlphaComponent(0.32).setStroke()
                    sep.stroke()
                }
                if let br = comp.bodyRect {
                    let aRect = NSRect(x: box.minX + 10, y: br.minY + 1, width: 21, height: 21)
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: aRect, xRadius: 5, yRadius: 5).fill()
                    let aAttrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12, weight: .bold), .foregroundColor: theme.accent]
                    let aStr = "A" as NSString
                    let aSz = aStr.size(withAttributes: aAttrs)
                    aStr.draw(at: NSPoint(x: aRect.midX - aSz.width / 2, y: aRect.midY - aSz.height / 2), withAttributes: aAttrs)
                }
            } else if id == "compare" {
                let neutralBg = NSColor.wxDynamic(
                    light: NSColor(srgbRed: 0.955, green: 0.958, blue: 0.965, alpha: 1.0),
                    dark: NSColor(srgbRed: 0.19, green: 0.195, blue: 0.21, alpha: 1.0)
                )
                let neutralBar = NSColor.secondaryLabelColor.withAlphaComponent(0.45)
                if let hr = comp.headRect {
                    let topBox = hr.insetBy(dx: 0, dy: -6)
                    neutralBg.setFill()
                    NSBezierPath(roundedRect: topBox, xRadius: 8, yRadius: 8).fill()
                    neutralBar.setFill()
                    NSRect(x: topBox.minX, y: topBox.minY, width: topBox.width, height: 2.5).fill()
                    Self.drawCornerPill("对照 A", in: topBox, bg: neutralBar.withAlphaComponent(0.22), fg: NSColor.secondaryLabelColor)
                }
                if let br = comp.bodyRect {
                    let botBox = br.insetBy(dx: 0, dy: -6)
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: botBox, xRadius: 8, yRadius: 8).fill()
                    theme.accent.setFill()
                    NSRect(x: botBox.minX, y: botBox.minY, width: botBox.width, height: 2.5).fill()
                    Self.drawCornerPill("对照 B", in: botBox, bg: theme.accent.withAlphaComponent(0.16), fg: theme.accent)
                }
            } else if id == "reveal" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10).fill()
                theme.accent.withAlphaComponent(0.4).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10)
                border.lineWidth = 1.0
                border.stroke()
                if let hr = comp.headRect {
                    Self.drawCornerPill("点击揭晓 ▾", in: hr.insetBy(dx: 0, dy: -4), bg: theme.accent, fg: .white)
                    let sepY = hr.maxY + 6
                    let sep = NSBezierPath()
                    sep.move(to: NSPoint(x: box.minX + 12, y: sepY))
                    sep.line(to: NSPoint(x: box.maxX - 12, y: sepY))
                    sep.lineWidth = 0.85
                    sep.setLineDash([4, 3], count: 2, phase: 0)
                    theme.accent.withAlphaComponent(0.42).setStroke()
                    sep.stroke()
                }
            } else if id == "fold" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9).fill()
                if let hr = comp.headRect {
                    theme.accent.withAlphaComponent(0.4).setFill()
                    NSRect(x: box.minX + 12, y: hr.maxY + 6, width: max(0, box.width - 24), height: 1).fill()
                }
                theme.accent.withAlphaComponent(0.4).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9)
                border.lineWidth = 0.9
                border.stroke()
            } else if id == "quote" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: 4, height: box.height).fill()
                let markAttrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont(name: "Georgia-Bold", size: 32) ?? NSFont.systemFont(ofSize: 32, weight: .bold),
                    .foregroundColor: theme.accent.withAlphaComponent(0.24)
                ]
                ("“" as NSString).draw(at: NSPoint(x: box.minX + 8, y: box.minY - 2), withAttributes: markAttrs)
                if let br = comp.bodyRect {
                    theme.accent.withAlphaComponent(0.32).setFill()
                    NSRect(x: box.minX + 28, y: br.minY - 4, width: 28, height: 1.25).fill()
                }
            } else if id == "notice" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 7, yRadius: 7).fill()
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: 4.5, height: box.height).fill()
                Self.drawCornerPill("重点提示", in: box, bg: theme.accent.withAlphaComponent(0.15), fg: theme.accent)
            } else if id == "shadowcard" {
                let shadowRect = box.offsetBy(dx: 4, dy: 4)
                theme.tint.setFill()
                NSBezierPath(roundedRect: shadowRect, xRadius: 9, yRadius: 9).fill()
                NSColor.textBackgroundColor.setFill()
                NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9).fill()
                theme.accent.withAlphaComponent(0.45).setStroke()
                let outer = NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9)
                outer.lineWidth = 1.0
                outer.stroke()
                let inner = NSBezierPath(roundedRect: box.insetBy(dx: 4, dy: 4), xRadius: 6, yRadius: 6)
                inner.lineWidth = 0.8
                inner.setLineDash([3, 3], count: 2, phase: 0)
                theme.accent.withAlphaComponent(0.35).setStroke()
                inner.stroke()
            } else if id == "follow" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10).fill()
                theme.accent.withAlphaComponent(0.55).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10)
                border.lineWidth = 1.0
                border.stroke()
                Self.drawCornerPill("+ 关注", in: box, bg: theme.accent, fg: .white)
            } else if id == "engage" {
                let tallBox = NSRect(x: box.minX, y: box.minY, width: box.width, height: box.height + 24)
                theme.tint.setFill()
                NSBezierPath(roundedRect: tallBox, xRadius: 10, yRadius: 10).fill()
                theme.accent.withAlphaComponent(0.28).setStroke()
                let border = NSBezierPath(roundedRect: tallBox, xRadius: 10, yRadius: 10)
                border.lineWidth = 0.85
                border.stroke()
                let pills = ["👍 点赞", "✨ 在看", "↗ 转发"]
                let pillW: CGFloat = 68
                let gap: CGFloat = 10
                let totalW = CGFloat(pills.count) * pillW + CGFloat(pills.count - 1) * gap
                var px = tallBox.midX - totalW / 2
                let py = box.maxY + 2
                let pAttrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 10.5, weight: .medium), .foregroundColor: theme.accent]
                for title in pills {
                    let r = NSRect(x: px, y: py, width: pillW, height: 20)
                    NSColor.textBackgroundColor.setFill()
                    NSBezierPath(roundedRect: r, xRadius: 10, yRadius: 10).fill()
                    theme.accent.withAlphaComponent(0.35).setStroke()
                    let b = NSBezierPath(roundedRect: r, xRadius: 10, yRadius: 10)
                    b.lineWidth = 0.75
                    b.stroke()
                    let s = title as NSString
                    let sz = s.size(withAttributes: pAttrs)
                    s.draw(at: NSPoint(x: r.midX - sz.width / 2, y: r.midY - sz.height / 2), withAttributes: pAttrs)
                    px += pillW + gap
                }
            } else if id == "rec" {
                NSColor.textBackgroundColor.setFill()
                NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10).fill()
                if let hr = comp.headRect {
                    let headBand = NSRect(x: box.minX, y: box.minY, width: box.width, height: (hr.maxY - box.minY) + 6)
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: headBand, xRadius: 9, yRadius: 9).fill()
                }
                theme.accent.setFill()
                NSRect(x: box.minX, y: box.minY, width: box.width, height: 3).fill()
                theme.accent.withAlphaComponent(0.32).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10)
                border.lineWidth = 0.9
                border.stroke()
                for lr in comp.lineRects.dropFirst().dropLast() {
                    theme.accent.withAlphaComponent(0.16).setFill()
                    NSRect(x: box.minX + 14, y: lr.maxY + 3, width: box.width - 28, height: 0.75).fill()
                }
            } else if id == "split" {
                let midY = box.midY
                let segW = max(24, box.width * 0.34)
                theme.accent.withAlphaComponent(0.42).setFill()
                NSRect(x: box.minX + 12, y: midY - 0.5, width: segW, height: 1.0).fill()
                NSRect(x: box.maxX - 12 - segW, y: midY - 0.5, width: segW, height: 1.0).fill()
            } else if id == "pathline" {
                let wave = NSBezierPath()
                let y0 = box.maxY - 3
                let stepsCount = 24
                for s in 0...stepsCount {
                    let t = CGFloat(s) / CGFloat(stepsCount)
                    let x = box.minX + 14 + (box.width - 28) * t
                    let y = y0 + sin(t * .pi * 4) * 3.5
                    if s == 0 { wave.move(to: NSPoint(x: x, y: y)) } else { wave.line(to: NSPoint(x: x, y: y)) }
                }
                wave.lineWidth = 1.4
                theme.accent.withAlphaComponent(0.45).setStroke()
                wave.stroke()
                theme.accent.setFill()
                for frac in [CGFloat(0.22), CGFloat(0.78)] {
                    let x = box.minX + 14 + (box.width - 28) * frac
                    let y = y0 + sin(frac * .pi * 4) * 3.5
                    NSBezierPath(ovalIn: NSRect(x: x - 3.5, y: y - 3.5, width: 7, height: 7)).fill()
                }
            } else if id == "ticker" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: box.height / 2, yRadius: box.height / 2).fill()
                theme.accent.withAlphaComponent(0.35).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: box.height / 2, yRadius: box.height / 2)
                border.lineWidth = 0.9
                border.stroke()
                let chevAttrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: theme.accent.withAlphaComponent(0.55)]
                let chev = "»" as NSString
                let sz = chev.size(withAttributes: chevAttrs)
                chev.draw(at: NSPoint(x: box.minX + 14, y: box.midY - sz.height / 2), withAttributes: chevAttrs)
                chev.draw(at: NSPoint(x: box.maxX - 14 - sz.width, y: box.midY - sz.height / 2), withAttributes: chevAttrs)
            } else if id == "ticketcard" {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10).fill()
                theme.accent.withAlphaComponent(0.65).setStroke()
                let dashed = NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10)
                dashed.lineWidth = 1.0
                dashed.setLineDash([4, 3], count: 2, phase: 0)
                dashed.stroke()
                if let hr = comp.headRect {
                    let sepY = hr.maxY + 5
                    let sep = NSBezierPath()
                    sep.move(to: NSPoint(x: box.minX + 10, y: sepY))
                    sep.line(to: NSPoint(x: box.maxX - 10, y: sepY))
                    sep.lineWidth = 0.85
                    sep.setLineDash([3, 3], count: 2, phase: 0)
                    theme.accent.withAlphaComponent(0.45).setStroke()
                    sep.stroke()
                }
            } else if let photoLabel = Self.photoComponentLabels[id] {
                if id == "photoframe" || id == "photocard" {
                    let shadow = box.offsetBy(dx: 0, dy: 3)
                    NSColor.black.withAlphaComponent(0.06).setFill()
                    NSBezierPath(roundedRect: shadow, xRadius: 8, yRadius: 8).fill()
                    NSColor.textBackgroundColor.setFill()
                    NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8).fill()
                    NSColor.separatorColor.withAlphaComponent(0.45).setStroke()
                    let border = NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8)
                    border.lineWidth = 1.0
                    border.stroke()
                } else if id == "qrnote" {
                    theme.tint.setFill()
                    NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10).fill()
                    theme.accent.withAlphaComponent(0.6).setStroke()
                    let dashed = NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10)
                    dashed.lineWidth = 1.0
                    dashed.setLineDash([4, 3], count: 2, phase: 0)
                    dashed.stroke()
                } else {
                    theme.tint.withAlphaComponent(0.65).setFill()
                    NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9).fill()
                    theme.accent.withAlphaComponent(0.28).setStroke()
                    let border = NSBezierPath(roundedRect: box, xRadius: 9, yRadius: 9)
                    border.lineWidth = 0.85
                    border.stroke()
                }
                Self.drawCornerPill(photoLabel, in: box, bg: theme.accent.withAlphaComponent(0.16), fg: theme.accent)
            } else {
                theme.tint.setFill()
                NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8).fill()
                theme.accent.withAlphaComponent(0.22).setStroke()
                let border = NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8)
                border.lineWidth = 0.75
                border.stroke()
            }
        }
    }

    private static let photoComponentLabels: [String: String] = [
        "gallery": "横滑图集",
        "photoplay": "自动轮播",
        "phototap": "点击换图",
        "phototitle": "封面图标题",
        "photocard": "图文明信片",
        "photoframe": "白边相纸",
        "roundphoto": "圆形裁切",
        "photopair": "双列拼图",
        "photogrid": "三列相册",
        "photostory": "左图右文",
        "photolead": "头图组照",
        "qrnote": "二维码卡"
    ]

    private static func drawCornerPill(_ text: String, in rect: NSRect, bg: NSColor, fg: NSColor) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 10, weight: .semibold),
            .foregroundColor: fg
        ]
        let str = text as NSString
        let sz = str.size(withAttributes: attrs)
        let pillW = sz.width + 12
        let pillH = sz.height + 5
        let pillRect = NSRect(x: rect.maxX - pillW - 8, y: rect.minY + 6, width: pillW, height: pillH)
        bg.setFill()
        NSBezierPath(roundedRect: pillRect, xRadius: pillH / 2, yRadius: pillH / 2).fill()
        str.draw(at: NSPoint(x: pillRect.minX + 6, y: pillRect.minY + 2.5), withAttributes: attrs)
    }

    override func resetCursorRects() {
        discardCursorRects()
        if controller?.isDraggingBlock == true {
            addCursorRect(visibleRect, cursor: .closedHand)
            return
        }
        let gutterRight = max(0, textContainerOrigin.x - 4)
        let gutterRect = NSRect(x: visibleRect.minX, y: visibleRect.minY, width: max(0, gutterRight - visibleRect.minX), height: visibleRect.height)
        if gutterRect.width > 0 {
            addCursorRect(gutterRect, cursor: .arrow)
        }
        let textRect = NSRect(x: max(visibleRect.minX, gutterRight), y: visibleRect.minY, width: max(0, visibleRect.maxX - max(visibleRect.minX, gutterRight)), height: visibleRect.height)
        if textRect.width > 0 {
            addCursorRect(textRect, cursor: .iBeam)
        }
    }

    private static let markerRegex = try! NSRegularExpression(pattern: #"^(\d+(?:\.\d+)*\.\s*|[•◦▪]\s*)"#)
    private var hoverTrackingArea: NSTrackingArea?

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = hoverTrackingArea { removeTrackingArea(existing) }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseMoved, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        hoverTrackingArea = area
    }

    override func mouseMoved(with event: NSEvent) {
        super.mouseMoved(with: event)
        guard let controller,
              !controller.isDraggingBlock,
              !controller.isGutterPopoverOpen,
              let scrollView = enclosingScrollView,
              let storage = textStorage, storage.length > 0 else { return }
        let ptInTV = convert(event.locationInWindow, from: nil)
        let ptInScroll = scrollView.convert(event.locationInWindow, from: nil)
        controller.updateHoverState(mouseYInScroll: ptInScroll.y, textViewPoint: ptInTV)
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if window?.firstResponder === self {
            let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            if flags == .command, let chars = event.charactersIgnoringModifiers?.lowercased() {
                switch chars {
                case "b":
                    Task { @MainActor in controller?.toggleBold() }
                    return true
                case "i":
                    Task { @MainActor in controller?.toggleItalic() }
                    return true
                case "u":
                    Task { @MainActor in controller?.toggleUnderline() }
                    return true
                default:
                    break
                }
            } else if flags == [.command, .option] {
                if event.keyCode == 126 {
                    Task { @MainActor in controller?.moveCurrentParagraph(up: true) }
                    return true
                } else if event.keyCode == 125 {
                    Task { @MainActor in controller?.moveCurrentParagraph(up: false) }
                    return true
                }
                if let chars = event.charactersIgnoringModifiers?.lowercased() {
                    switch chars {
                    case "c":
                        Task { @MainActor in controller?.copyInlineFormatSnapshot() }
                        return true
                    case "v":
                        Task { @MainActor in controller?.pasteCopiedFormat() }
                        return true
                    default:
                        break
                    }
                }
            }
        }
        return super.performKeyEquivalent(with: event)
    }

    override func insertText(_ string: Any, replacementRange: NSRange) {
        super.insertText(string, replacementRange: replacementRange)
        guard !hasMarkedText(), let s = (string as? String) ?? (string as? NSAttributedString)?.string else { return }
        if s == "/", let storage = textStorage {
            let sel = selectedRange()
            let ns = storage.string as NSString
            let pr = ns.paragraphRange(for: NSRange(location: min(sel.location, storage.length), length: 0))
            let line = ns.substring(with: pr).trimmingCharacters(in: .whitespacesAndNewlines)
            if line == "/" {
                Task { @MainActor in controller?.showSlashMenu = true }
            }
        } else if controller?.showSlashMenu == true {
            Task { @MainActor in controller?.showSlashMenu = false }
        }
    }

    override func cancelOperation(_ sender: Any?) {
        Task { @MainActor in controller?.cancelInteractiveModes() }
    }

    override func paste(_ sender: Any?) {
        let pb = NSPasteboard.general
        if let onUpload = controller?.onUploadImageData {
            if let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
               let first = urls.first,
               ["png", "jpg", "jpeg", "gif", "webp", "heic"].contains(first.pathExtension.lowercased()),
               let data = try? Data(contentsOf: first) {
                onUpload(data, first.lastPathComponent)
                return
            }
            if let png = pb.data(forType: .png) {
                onUpload(png, "paste-\(Int(Date().timeIntervalSince1970)).png")
                return
            }
            if let tiff = pb.data(forType: .tiff),
               let rep = NSBitmapImageRep(data: tiff),
               let png = rep.representation(using: .png, properties: [:]) {
                onUpload(png, "paste-\(Int(Date().timeIntervalSince1970)).png")
                return
            }
        }
        super.paste(sender)
    }

    private static let supportedImageExts: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif"]

    private func draggedImageURLs(from info: NSDraggingInfo) -> [URL] {
        let pb = info.draggingPasteboard
        guard let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] else {
            return []
        }
        return urls.filter { Self.supportedImageExts.contains($0.pathExtension.lowercased()) }
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if !draggedImageURLs(from: sender).isEmpty {
            return .copy
        }
        return super.draggingEntered(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let imgURLs = draggedImageURLs(from: sender)
        if !imgURLs.isEmpty, let onUpload = controller?.onUploadImageData {
            for url in imgURLs {
                if let data = try? Data(contentsOf: url) {
                    onUpload(data, url.lastPathComponent)
                }
            }
            return true
        }
        return super.performDragOperation(sender)
    }

    override func insertTab(_ sender: Any?) {
        if handleListIndent(delta: 1) { return }
        insertText("\u{3000}\u{3000}", replacementRange: selectedRange())
    }

    override func insertBacktab(_ sender: Any?) {
        if handleListIndent(delta: -1) { return }
    }

    override func insertNewline(_ sender: Any?) {
        if hasMarkedText() {
            super.insertNewline(sender)
            return
        }
        guard let storage = textStorage else {
            super.insertNewline(sender)
            return
        }
        let sel = selectedRange()
        let ns = storage.string as NSString
        let paraRange = ns.paragraphRange(for: sel)
        let theme = controller?.activeTheme ?? .default
        if paraRange.length > 0,
           let kindStr = storage.attribute(.wxBlockKind, at: paraRange.location, effectiveRange: nil) as? String,
           let kind = WechatBlockKind(rawValue: kindStr),
           (kind == .orderedList || kind == .bulletList) {
            let depth = (storage.attribute(.wxListDepth, at: paraRange.location, effectiveRange: nil) as? Int) ?? 0
            let lineText = ns.substring(with: paraRange).trimmingCharacters(in: .newlines)
            let stripped = Self.stripMarker(from: lineText).trimmingCharacters(in: .whitespaces)

            if stripped.isEmpty {
                if depth > 0 {
                    _ = handleListIndent(delta: -1)
                } else {
                    let removeRange = NSRange(location: paraRange.location, length: lineText.utf16.count)
                    if shouldChangeText(in: removeRange, replacementString: "") {
                        storage.replaceCharacters(in: removeRange, with: "")
                        let base = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: theme)
                        if paraRange.location < storage.length {
                            storage.setAttributes(base, range: NSRange(location: paraRange.location, length: 1))
                        }
                        typingAttributes = base
                        didChangeText()
                        renumberAllLists()
                        controller?.syncSelectionState()
                    }
                }
                return
            }

            let nextPrefix = kind == .orderedList ? "1. " : WechatMarkdownCodec.bulletPrefix(depth: depth)
            let attrs = WechatMarkdownCodec.baseAttributes(kind: kind, depth: depth, theme: theme)
            let insertion = NSAttributedString(string: "\n" + nextPrefix, attributes: attrs)
            if shouldChangeText(in: sel, replacementString: insertion.string) {
                storage.replaceCharacters(in: sel, with: insertion)
                setSelectedRange(NSRange(location: sel.location + insertion.length, length: 0))
                typingAttributes = attrs
                didChangeText()
                renumberAllLists()
                controller?.syncSelectionState()
            }
            return
        }

        super.insertNewline(sender)
        if let curKind = typingAttributes[.wxBlockKind] as? String,
           curKind == WechatBlockKind.h1.rawValue || curKind == WechatBlockKind.h2.rawValue || curKind == WechatBlockKind.h3.rawValue {
            typingAttributes = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: theme)
            controller?.syncSelectionState()
        }
    }

    override func deleteBackward(_ sender: Any?) {
        if hasMarkedText() {
            super.deleteBackward(sender)
            return
        }
        guard let storage = textStorage else {
            super.deleteBackward(sender)
            return
        }
        let sel = selectedRange()
        let theme = controller?.activeTheme ?? .default
        if sel.length == 0 {
            let ns = storage.string as NSString
            let paraRange = ns.paragraphRange(for: sel)
            if paraRange.length > 0,
               let kindStr = storage.attribute(.wxBlockKind, at: paraRange.location, effectiveRange: nil) as? String,
               let kind = WechatBlockKind(rawValue: kindStr),
               (kind == .orderedList || kind == .bulletList) {
                let lineText = ns.substring(with: paraRange)
                let markerLen = Self.markerLength(in: lineText)
                if markerLen > 0 && sel.location <= paraRange.location + markerLen {
                    let depth = (storage.attribute(.wxListDepth, at: paraRange.location, effectiveRange: nil) as? Int) ?? 0
                    if depth > 0 {
                        _ = handleListIndent(delta: -1)
                    } else {
                        let markerRange = NSRange(location: paraRange.location, length: markerLen)
                        if shouldChangeText(in: markerRange, replacementString: "") {
                            storage.replaceCharacters(in: markerRange, with: "")
                            let updatedPara = (storage.string as NSString).paragraphRange(for: NSRange(location: paraRange.location, length: 0))
                            let base = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: theme)
                            if updatedPara.length > 0 {
                                storage.addAttributes([
                                    .wxBlockKind: WechatBlockKind.paragraph.rawValue,
                                    .wxListDepth: 0,
                                    .paragraphStyle: base[.paragraphStyle]!
                                ], range: updatedPara)
                            }
                            typingAttributes = base
                            setSelectedRange(NSRange(location: paraRange.location, length: 0))
                            didChangeText()
                            renumberAllLists()
                            controller?.syncSelectionState()
                        }
                    }
                    return
                }
            }
        }
        super.deleteBackward(sender)
        renumberAllLists()
    }

    @discardableResult
    func handleListIndent(delta: Int) -> Bool {
        guard let storage = textStorage, storage.length > 0 else { return false }
        let sel = selectedRange()
        let ns = storage.string as NSString
        let paraRange = ns.paragraphRange(for: sel)
        guard paraRange.location < storage.length,
              let kindStr = storage.attribute(.wxBlockKind, at: paraRange.location, effectiveRange: nil) as? String,
              let kind = WechatBlockKind(rawValue: kindStr),
              (kind == .orderedList || kind == .bulletList) else {
            return false
        }
        let currentDepth = (storage.attribute(.wxListDepth, at: paraRange.location, effectiveRange: nil) as? Int) ?? 0
        let nextDepth = max(0, min(4, currentDepth + delta))
        if nextDepth == currentDepth { return true }

        let theme = controller?.activeTheme ?? .default
        storage.beginEditing()
        storage.addAttribute(.wxListDepth, value: nextDepth, range: paraRange)
        let ps = WechatMarkdownCodec.paragraphStyle(kind: kind, depth: nextDepth, theme: theme)
        storage.addAttribute(.paragraphStyle, value: ps, range: paraRange)
        storage.endEditing()
        typingAttributes[.wxListDepth] = nextDepth
        typingAttributes[.paragraphStyle] = ps
        renumberAllLists()
        controller?.notifyTextChanged()
        controller?.syncSelectionState()
        return true
    }

    func applyBlockKind(_ kind: WechatBlockKind, theme: WechatRenderTheme) {
        guard let storage = textStorage else { return }
        let sel = selectedRange()
        let ns = storage.string as NSString
        let paraRange = ns.paragraphRange(for: sel)
        let base = WechatMarkdownCodec.baseAttributes(kind: kind, depth: 0, theme: theme)

        if paraRange.length == 0 {
            if kind == .orderedList || kind == .bulletList {
                let prefix = kind == .orderedList ? "1. " : WechatMarkdownCodec.bulletPrefix(depth: 0)
                let ins = NSAttributedString(string: prefix, attributes: base)
                storage.replaceCharacters(in: sel, with: ins)
                setSelectedRange(NSRange(location: sel.location + ins.length, length: 0))
                renumberAllLists()
            }
            typingAttributes = base
            return
        }

        storage.beginEditing()
        let lineText = ns.substring(with: paraRange)
        let existingMarkerLen = Self.markerLength(in: lineText)
        let newPrefix: String
        if kind == .orderedList {
            newPrefix = "1. "
        } else if kind == .bulletList {
            newPrefix = WechatMarkdownCodec.bulletPrefix(depth: 0)
        } else {
            newPrefix = ""
        }

        let markerRange = NSRange(location: paraRange.location, length: existingMarkerLen)
        storage.replaceCharacters(in: markerRange, with: newPrefix)
        let delta = newPrefix.utf16.count - existingMarkerLen
        let updatedRange = NSRange(location: paraRange.location, length: max(0, paraRange.length + delta))
        if updatedRange.length > 0 {
            storage.addAttributes(base, range: updatedRange)
        }
        storage.endEditing()

        let newLoc = max(paraRange.location + newPrefix.utf16.count, sel.location + delta)
        setSelectedRange(NSRange(location: min(newLoc, storage.length), length: sel.length))
        typingAttributes = base
        renumberAllLists()
    }

    func applyInlineAttributes(_ mutate: (inout [NSAttributedString.Key: Any]) -> Void) {
        guard let storage = textStorage else { return }
        let sel = selectedRange()
        if sel.length == 0 {
            var next = typingAttributes
            mutate(&next)
            typingAttributes = next
            return
        }
        storage.beginEditing()
        storage.enumerateAttributes(in: sel) { attrs, range, _ in
            var next = attrs
            mutate(&next)
            storage.setAttributes(next, range: range)
        }
        storage.endEditing()
    }

    func renumberAllLists() {
        guard !hasMarkedText(), let storage = textStorage, storage.length > 0 else { return }
        let originalSel = selectedRange()
        var adjustedSel = originalSel
        var counters: [Int] = []
        var loc = 0

        storage.beginEditing()
        while loc < storage.length {
            let ns = storage.string as NSString
            let paraRange = ns.paragraphRange(for: NSRange(location: loc, length: 0))
            guard paraRange.length > 0 else { break }

            let kindStr = storage.attribute(.wxBlockKind, at: paraRange.location, effectiveRange: nil) as? String
            let kind = kindStr.flatMap(WechatBlockKind.init(rawValue:)) ?? .paragraph
            let rawDepth = (storage.attribute(.wxListDepth, at: paraRange.location, effectiveRange: nil) as? Int) ?? 0

            if kind == .orderedList {
                // Clamp depth so numbering NEVER skips a level (e.g. 1. -> 1.1.1.)
                let depth = min(rawDepth, counters.count)
                if depth != rawDepth {
                    storage.addAttribute(.wxListDepth, value: depth, range: paraRange)
                }
                while counters.count <= depth { counters.append(0) }
                if counters.count > depth + 1 { counters.removeLast(counters.count - (depth + 1)) }
                counters[depth] += 1
                let desired = counters.map(String.init).joined(separator: ".") + ". "
                let line = ns.substring(with: paraRange)
                let curLen = Self.markerLength(in: line)
                let curMarker = curLen > 0 ? (line as NSString).substring(to: curLen) : ""
                if curMarker != desired {
                    let replaceRange = NSRange(location: paraRange.location, length: curLen)
                    let attrs = storage.attributes(at: paraRange.location, effectiveRange: nil)
                    storage.replaceCharacters(in: replaceRange, with: NSAttributedString(string: desired, attributes: attrs))
                    let delta = desired.utf16.count - curLen
                    if adjustedSel.location > paraRange.location {
                        adjustedSel.location = max(paraRange.location, adjustedSel.location + delta)
                    }
                    loc = paraRange.location + paraRange.length + delta
                    continue
                }
            } else if kind == .bulletList {
                counters.removeAll()
                let desired = WechatMarkdownCodec.bulletPrefix(depth: rawDepth)
                let line = ns.substring(with: paraRange)
                let curLen = Self.markerLength(in: line)
                let curMarker = curLen > 0 ? (line as NSString).substring(to: curLen) : ""
                if curMarker != desired {
                    let replaceRange = NSRange(location: paraRange.location, length: curLen)
                    let attrs = storage.attributes(at: paraRange.location, effectiveRange: nil)
                    storage.replaceCharacters(in: replaceRange, with: NSAttributedString(string: desired, attributes: attrs))
                    let delta = desired.utf16.count - curLen
                    if adjustedSel.location > paraRange.location {
                        adjustedSel.location = max(paraRange.location, adjustedSel.location + delta)
                    }
                    loc = paraRange.location + paraRange.length + delta
                    continue
                }
            } else {
                counters.removeAll()
            }
            loc = paraRange.location + paraRange.length
        }
        storage.endEditing()

        let clampedLoc = min(adjustedSel.location, storage.length)
        let clampedLen = min(adjustedSel.length, max(0, storage.length - clampedLoc))
        if selectedRange().location != clampedLoc || selectedRange().length != clampedLen {
            setSelectedRange(NSRange(location: clampedLoc, length: clampedLen))
        }
    }

    private static func markerLength(in line: String) -> Int {
        let ns = line as NSString
        guard let m = markerRegex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else {
            return 0
        }
        return m.range.length
    }

    private static func stripMarker(from line: String) -> String {
        let len = markerLength(in: line)
        guard len > 0 else { return line }
        return (line as NSString).substring(from: len)
    }
}

struct PagesCanvasRepresentable: NSViewRepresentable {
    @ObservedObject var controller: EditorController
    var zoom: CGFloat

    func makeCoordinator() -> Coordinator {
        Coordinator(controller: controller)
    }

    func makeNSView(context: Context) -> NSScrollView {
        let scrollView = NSScrollView()
        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = false
        scrollView.autohidesScrollers = true
        scrollView.drawsBackground = false
        scrollView.borderType = .noBorder
        scrollView.automaticallyAdjustsContentInsets = false
        scrollView.contentInsets = NSEdgeInsets(top: 0, left: 0, bottom: 56, right: 0)

        // Explicitly construct NSTextView backed by TextKit 2 (NSTextLayoutManager + NSTextContentStorage)!
        let textView = PagesTextView(usingTextLayoutManager: true)
        textView.controller = controller
        textView.delegate = context.coordinator
        textView.isRichText = true
        textView.allowsUndo = true
        textView.usesFontPanel = true
        textView.usesRuler = false
        textView.usesFindBar = true
        textView.isIncrementalSearchingEnabled = true
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isContinuousSpellCheckingEnabled = false
        textView.drawsBackground = true
        textView.backgroundColor = .clear
        textView.textContainerInset = NSSize(width: controller.activeTheme.horizontalInset, height: 24)
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.textContainer?.widthTracksTextView = true
        textView.textContainer?.containerSize = NSSize(width: 680, height: CGFloat.greatestFiniteMagnitude)
        textView.typingAttributes = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: controller.activeTheme)
        textView.registerForDraggedTypes([.fileURL, .png, .tiff])

        scrollView.documentView = textView
        scrollView.contentView.postsBoundsChangedNotifications = true
        context.coordinator.observeScroll(clipView: scrollView.contentView)
        controller.attachTextView(textView)
        return scrollView
    }

    func updateNSView(_ scrollView: NSScrollView, context: Context) {
        if scrollView.magnification != zoom {
            scrollView.magnification = zoom
            Task { @MainActor in controller.updateGutterPosition() }
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        let controller: EditorController
        private var scrollObserver: NSObjectProtocol?

        init(controller: EditorController) {
            self.controller = controller
        }

        deinit {
            if let obs = scrollObserver { NotificationCenter.default.removeObserver(obs) }
        }

        func observeScroll(clipView: NSClipView) {
            if let obs = scrollObserver { NotificationCenter.default.removeObserver(obs) }
            scrollObserver = NotificationCenter.default.addObserver(
                forName: NSView.boundsDidChangeNotification,
                object: clipView,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor in self?.controller.updateGutterPosition() }
            }
        }

        func textDidChange(_ notification: Notification) {
            Task { @MainActor in
                controller.hoveredBlockLocation = nil
                controller.notifyTextChanged()
                controller.syncSelectionState()
            }
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            Task { @MainActor in
                controller.hoveredBlockLocation = nil
                controller.applyFormatPainterIfActive()
                controller.syncSelectionState()
            }
        }
    }
}
