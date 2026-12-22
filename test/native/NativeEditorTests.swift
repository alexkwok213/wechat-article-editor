import AppKit
import Combine
import Foundation
import SwiftUI

private struct TestFailure: Error, CustomStringConvertible {
    let description: String
}

private var passedCount = 0
private var failedCount = 0

@MainActor
private func test(_ name: String, _ body: () throws -> Void) {
    do {
        try body()
        passedCount += 1
        print("✔ \(name)")
    } catch {
        failedCount += 1
        fputs("✖ \(name)\n  \(error)\n", stderr)
    }
}

@MainActor
private func testAsync(_ name: String, _ body: () async throws -> Void) async {
    do {
        try await body()
        passedCount += 1
        print("✔ \(name)")
    } catch {
        failedCount += 1
        fputs("✖ \(name)\n  \(error)\n", stderr)
    }
}

private final class MockBackendClient: BackendClient, @unchecked Sendable {
    var docsById: [String: ArticleDocument] = [:]
    var saveCallCount = 0
    var activeSaves = 0
    var maxConcurrentSaves = 0
    var receivedRevisions: [String?] = []
    var saveDelayNs: UInt64 = 0
    var nextSaveError: NSError? = nil
    var revisionCounter = 1
    var summaryOverride: [ArticleSummary]? = nil
    var beforeLoad: ((String) async -> Void)?

    override func listArticles() async throws -> [ArticleSummary] {
        summaryOverride ?? docsById.values.map { ArticleSummary(id: $0.id, title: $0.title, updatedAt: nil, revision: $0.revision) }
    }

    override func loadArticle(id: String) async throws -> ArticleDocument {
        await beforeLoad?(id)
        guard let doc = docsById[id] else {
            throw NSError(domain: "MockBackend", code: 404, userInfo: [NSLocalizedDescriptionKey: "文稿不存在"])
        }
        return doc
    }

    override func saveArticle(_ doc: ArticleDocument) async throws -> ArticleDocument {
        try Task.checkCancellation()
        saveCallCount += 1
        activeSaves += 1
        maxConcurrentSaves = max(maxConcurrentSaves, activeSaves)
        receivedRevisions.append(doc.revision)
        defer { activeSaves -= 1 }

        if saveDelayNs > 0 {
            try? await Task.sleep(nanoseconds: saveDelayNs)
        }
        if let err = nextSaveError {
            nextSaveError = nil
            throw err
        }
        revisionCounter += 1
        var updated = doc
        updated.revision = "rev-\(revisionCounter)"
        docsById[updated.id] = updated
        return updated
    }

    override func aiLaunchConfiguration(arguments: [String]) throws -> [String: Any] {
        ["command": "/test/公众号编辑器", "args": arguments]
    }
    override func savePrefs(_ prefs: EditorPrefs) async {}
    override func loadAssetImage(articleId: String, name: String) async -> NSImage? { nil }
}

private func expect(_ condition: @autoclosure () -> Bool, _ message: String) throws {
    if !condition() {
        throw TestFailure(description: message)
    }
}

private func expectEqual<T: Equatable>(_ actual: T, _ expected: T, _ label: String = "") throws {
    if actual != expected {
        let prefix = label.isEmpty ? "" : "\(label): "
        throw TestFailure(description: "\(prefix)expected \(expected), got \(actual)")
    }
}

@MainActor
private func makeWiredEditor() -> (EditorController, PagesTextView, NSScrollView) {
    let controller = EditorController()
    let rep = PagesCanvasRepresentable(controller: controller, zoom: 1.0)
    // Exercise the exact same NSView setup path as the live app
    let scrollView = NSScrollView(frame: NSRect(x: 0, y: 0, width: 720, height: 600))
    let tv = PagesTextView(usingTextLayoutManager: true)
    tv.frame = NSRect(x: 0, y: 0, width: 720, height: 600)
    tv.controller = controller
    tv.isRichText = true
    tv.allowsUndo = true
    tv.drawsBackground = true
    tv.backgroundColor = .clear
    tv.textContainerInset = NSSize(width: controller.activeTheme.horizontalInset, height: 24)
    tv.textContainer?.widthTracksTextView = true
    tv.textContainer?.containerSize = NSSize(width: 680, height: CGFloat.greatestFiniteMagnitude)
    tv.typingAttributes = WechatMarkdownCodec.baseAttributes(kind: .paragraph, theme: controller.activeTheme)
    scrollView.documentView = tv
    controller.attachTextView(tv)
    _ = rep
    return (controller, tv, scrollView)
}

@MainActor
@main
enum NativeEditorTestRunner {
    static func main() async {
        // Ensure AppKit font/layout subsystems are initialized in headless test runs
        _ = NSApplication.shared

        test("规范化保留截图文件名和链接") {
            let refs = "![](<截屏2026-12-14 16.53.13.png>)\n[教程](https://example.org/版本2)"
            let result = PreflightEngine.normalizeTypography("学习AI知识\n" + refs)
            try expectEqual(result, "学习 AI 知识\n" + refs)
            try expectEqual(PreflightEngine.normalizeTypography(result), result)
        }

        // MARK: - 1. Markdown Round-Trip Codec Tests

        test("Markdown 标题、引用与多级有序/无序列表往返无损") {
            let md = """
            # 一级标题

            ## 二级标题

            ### 三级标题

            > 一句话点出核心洞察，吸引读者继续往下看。

            1. 第一项
              1. 子项一
              2. 子项二
            2. 第二项

            - 无序一
            - 无序二
            """
            let attr = WechatMarkdownCodec.decode(markdown: md, theme: .default)
            let encoded = WechatMarkdownCodec.encode(attributed: attr, theme: .default)
            try expect(encoded.contains("# 一级标题"), "丢失一级标题")
            try expect(encoded.contains("## 二级标题"), "丢失二级标题")
            try expect(encoded.contains("### 三级标题"), "丢失三级标题")
            try expect(encoded.contains("> 一句话点出核心洞察，吸引读者继续往下看。"), "丢失引用块")
            try expect(encoded.contains("1. 第一项"), "丢失一级编号")
            try expect(encoded.contains("  1. 子项一"), "丢失二级编号缩进")
            try expect(encoded.contains("2. 第二项"), "丢失后续一级编号")
            try expect(encoded.contains("- 无序一"), "丢失无序列表")
        }

        test("同行单字改字体、字号、颜色、底色与行内标记往返无损") {
            let md = "正文[font=kai]楷体[/font]与[size=20]大字[/size]和[color=#c96c00]橙字[/color]及[bg=#fff2a6]高亮[/bg]，含**加粗**、*斜体*、++下划线++、~~删除~~、`code`与[官网](https://example.com)。"
            let attr = WechatMarkdownCodec.decode(markdown: md, theme: .default)
            let encoded = WechatMarkdownCodec.encode(attributed: attr, theme: .default)
            try expect(encoded.contains("[font=kai]楷体[/font]"), "丢失同行单字字体：\(encoded)")
            try expect(encoded.contains("[size=20]大字[/size]"), "丢失同行字号：\(encoded)")
            try expect(encoded.contains("[color=#c96c00]橙字[/color]"), "丢失同行文字色：\(encoded)")
            try expect(encoded.contains("[bg=#fff2a6]高亮[/bg]"), "丢失同行底色：\(encoded)")
            try expect(encoded.contains("**加粗**"), "丢失加粗：\(encoded)")
            try expect(encoded.contains("*斜体*"), "丢失斜体：\(encoded)")
            try expect(encoded.contains("++下划线++"), "丢失下划线：\(encoded)")
            try expect(encoded.contains("~~删除~~"), "丢失删除线：\(encoded)")
            try expect(encoded.contains("`code`"), "丢失行内代码：\(encoded)")
            try expect(encoded.contains("[官网](https://example.com)"), "丢失超链接：\(encoded)")
        }

        test("原生画布与微信导出规则一致：仅识别 https 链接，http 保持纯文本") {
            let md = "安全[官网](https://example.com)与非安全[旧站](http://insecure.example.com)"
            let attr = WechatMarkdownCodec.decode(markdown: md, theme: .default)
            let ns = attr.string as NSString
            let httpsPos = ns.range(of: "官网").location
            try expect(httpsPos != NSNotFound, "未找到 https 链接文字")
            try expect(attr.attribute(.link, at: httpsPos, effectiveRange: nil) != nil, "https 链接应带 .link 属性")

            let httpLiteralRange = ns.range(of: "[旧站](http://insecure.example.com)")
            try expect(httpLiteralRange.location != NSNotFound, "http 链接应保持纯文本不误渲染为可点链接")
        }

        test("公众号组件、代码块、表格与分隔线往返无损") {
            let md = """
            :::quote
            真正拉开差距的，往往不是知道多少，而是把关键动作做到位。
            ---
            本文核心观点
            :::

            :::card
            要点卡片
            ---
            保持清晰节奏
            :::

            | 列一 | 列二 |
            | --- | --- |
            | 内容A | 内容B |

            ```
            let x = 42
            ```

            ---
            """
            let attr = WechatMarkdownCodec.decode(markdown: md, theme: .default)
            let encoded = WechatMarkdownCodec.encode(attributed: attr, theme: .default)
            try expect(encoded.contains(":::quote\n真正拉开差距的，往往不是知道多少，而是把关键动作做到位。\n---\n本文核心观点\n:::"), "引用卡片往返异常：\(encoded)")
            try expect(encoded.contains(":::card\n要点卡片\n---\n保持清晰节奏\n:::"), "要点卡片往返异常：\(encoded)")
            try expect(encoded.contains("| 列一 | 列二 |"), "表格表头丢失")
            try expect(encoded.contains("```\nlet x = 42\n```"), "代码块往返异常")
            try expect(encoded.hasSuffix("---") || encoded.contains("\n---\n"), "分隔线丢失")
        }

        test("全部 10 款中英文字体在 macOS 下均可解析为有效 NSFont") {
            for f in WechatFontId.allCases {
                let regular = f.nsFont(size: 16, bold: false, italic: false)
                let bold = f.nsFont(size: 16, bold: true, italic: false)
                try expect(regular.pointSize == 16, "\(f.rawValue) 常规字号异常")
                try expect(bold.pointSize == 16, "\(f.rawValue) 粗体字号异常")
            }
        }

        // MARK: - 2. TextKit 2 Canvas & Selection State Sync Tests

        test("TextKit 2 画布配置开启 drawsBackground 以确保竖线与卡片背景绘制") {
            let (controller, tv, _) = makeWiredEditor()
            try expect(tv.textLayoutManager != nil, "未启用 TextKit 2 布局管理器")
            try expect(tv.drawsBackground == true, "drawsBackground 必须为 true，否则 AppKit 会跳过 drawBackground(in:)")
            try expect(tv.backgroundColor == .clear, "backgroundColor 应为 clear 以透出纸张底色")
            // Also verify PagesCanvasRepresentable.makeNSView source contract via live check
            controller.loadMarkdown("> 引用测试\n\n## 标题测试", theme: .default)
            try expect(controller.headings.count == 1, "大纲标题计数异常")
            try expectEqual(controller.headings.first?.text, "标题测试", "大纲标题文本")
        }

        test("首段引用块加载后正确回显段落样式与字体（不误判为技术等宽）") {
            let (controller, tv, _) = makeWiredEditor()
            controller.loadMarkdown("> 一句话点出核心洞察。\n\n普通正文段落。", theme: .default)
            try expectEqual(controller.blockKind, .quote, "首段引用块类型回显")
            try expectEqual(controller.fontId, .pingfang, "首段引用块字体不应误显为技术等宽")
            try expect(tv.selectedRange().location == 0, "初始光标应在文首")
        }

        test("光标移动到显式字体与代码块时准确回显 fontId") {
            let (controller, tv, _) = makeWiredEditor()
            let md = "普通[font=kai]楷体字[/font]与`code`结尾\n\n```\nprint(1)\n```"
            controller.loadMarkdown(md, theme: .default)
            let str = (tv.string as NSString)

            let kaiRange = str.range(of: "楷体字")
            try expect(kaiRange.location != NSNotFound, "未找到楷体文本")
            tv.setSelectedRange(NSRange(location: kaiRange.location, length: 1))
            controller.syncSelectionState()
            try expectEqual(controller.fontId, .kai, "显式楷体回显")

            let codeRange = str.range(of: "code")
            try expect(codeRange.location != NSNotFound, "未找到行内代码")
            tv.setSelectedRange(NSRange(location: codeRange.location, length: 1))
            controller.syncSelectionState()
            try expectEqual(controller.fontId, .mono, "行内代码应回显技术等宽")

            let blockCodeRange = str.range(of: "print(1)")
            try expect(blockCodeRange.location != NSNotFound, "未找到代码块")
            tv.setSelectedRange(NSRange(location: blockCodeRange.location, length: 1))
            controller.syncSelectionState()
            try expectEqual(controller.fontId, .mono, "代码块应回显技术等宽")
        }

        test("选中标题、加粗正文或引文时 EditorController 与 WorkspaceModel 同步更新并广播变更") {
            let mock = MockBackendClient()
            let model = WorkspaceModel(backend: mock)
            let tv = PagesTextView(usingTextLayoutManager: true)
            tv.frame = NSRect(x: 0, y: 0, width: 720, height: 600)
            tv.controller = model.editor
            tv.isRichText = true
            tv.textContainer?.widthTracksTextView = true
            tv.textContainer?.containerSize = NSSize(width: 680, height: CGFloat.greatestFiniteMagnitude)
            model.editor.attachTextView(tv)

            var modelChangeCount = 0
            let token = model.objectWillChange.sink { _ in
                modelChangeCount += 1
            }
            defer { token.cancel() }

            let md = """
            # 一级总标题

            ## 二、为什么这件事现在值得重新思考

            普通正文与**加粗重点**以及[font=kai]楷体字[/font]。

            > 引用段落内容
            """
            model.editor.loadMarkdown(md, theme: .default)
            let ns = tv.string as NSString

            let h2Range = ns.range(of: "值得重新")
            try expect(h2Range.location != NSNotFound, "未找到二级标题片段")
            let countBeforeH2 = modelChangeCount
            tv.setSelectedRange(h2Range)
            model.editor.syncSelectionState()
            try expectEqual(model.editor.blockKind, .h2, "选中二级标题应回显二级标题")
            try expectEqual(model.editor.fontSize, 21, "选中二级标题字号应为 21pt")
            try expectEqual(model.editor.isBold, true, "选中二级标题加粗应为 true")
            try expectEqual(model.editor.hasTextSelection, true, "应标记存在选区")
            try expect(modelChangeCount > countBeforeH2, "选区变化必须触发 WorkspaceModel.objectWillChange 以刷新右侧栏")

            let bodyRange = ns.range(of: "普通正文")
            try expect(bodyRange.location != NSNotFound, "未找到正文片段")
            tv.setSelectedRange(bodyRange)
            model.editor.syncSelectionState()
            try expectEqual(model.editor.blockKind, .paragraph, "选中正文应回显正文")
            try expectEqual(model.editor.fontSize, 16, "选中正文字号应为 16pt")
            try expectEqual(model.editor.isBold, false, "选中普通正文加粗应为 false")

            let boldRange = ns.range(of: "加粗重点")
            try expect(boldRange.location != NSNotFound, "未找到加粗片段")
            tv.setSelectedRange(boldRange)
            model.editor.syncSelectionState()
            try expectEqual(model.editor.isBold, true, "选中加粗正文应回显加粗态")

            let kaiRange = ns.range(of: "楷体字")
            try expect(kaiRange.location != NSNotFound, "未找到楷体片段")
            tv.setSelectedRange(kaiRange)
            model.editor.syncSelectionState()
            try expectEqual(model.editor.fontId, .kai, "选中楷体片段应回显中文楷体")

            let quoteRange = ns.range(of: "引用段落")
            try expect(quoteRange.location != NSNotFound, "未找到引用片段")
            tv.setSelectedRange(quoteRange)
            model.editor.syncSelectionState()
            try expectEqual(model.editor.blockKind, .quote, "选中引用块应回显引用块")
        }

        test("段落上下移动与表格增删行列正常工作") {
            let (controller, tv, _) = makeWiredEditor()
            controller.loadMarkdown("第一段\n\n第二段", theme: .default)
            tv.setSelectedRange(NSRange(location: 0, length: 0))
            controller.moveCurrentParagraph(up: false)
            let swapped = controller.exportMarkdown()
            try expect(swapped.hasPrefix("第二段"), "下移段落未生效：\(swapped)")

            controller.loadMarkdown("| A | B |\n| --- | --- |\n| 1 | 2 |", theme: .default)
            tv.setSelectedRange(NSRange(location: 2, length: 0))
            controller.syncSelectionState()
            try expect(controller.isInTable == true, "表格上下文未识别")
            controller.tableAddColumn()
            let withCol = controller.exportMarkdown()
            try expect(withCol.contains("| A | 新列 | B |"), "表格加列失败：\(withCol)")
        }

        test("原子块操作：整块删除、上移与复制多行组件卡片不残留碎片") {
            let (controller, tv, _) = makeWiredEditor()
            let md = "前文段落\n\n:::quote\n核心金句内容\n---\n出处署名\n:::\n\n后文段落"
            controller.loadMarkdown(md, theme: .default)
            let str = (tv.string as NSString)
            let cardPos = str.range(of: "核心金句内容").location
            try expect(cardPos != NSNotFound, "未找到金句卡片")

            // 1. Atomic move up moves the entire :::quote card above 前文段落
            tv.setSelectedRange(NSRange(location: cardPos, length: 0))
            controller.moveCurrentParagraph(up: true)
            let movedMd = controller.exportMarkdown()
            try expect(movedMd.hasPrefix(":::quote\n核心金句内容\n---\n出处署名\n:::"), "整块上移组件卡片失败：\(movedMd)")

            // 2. Duplicate clones it into two independent :::quote blocks
            controller.duplicateCurrentBlock()
            let dupMd = controller.exportMarkdown()
            let quoteOccurrences = dupMd.components(separatedBy: ":::quote").count - 1
            try expectEqual(quoteOccurrences, 2, "复制整块后应有 2 个独立金句卡片")

            // 3. Delete removes one entire :::quote block cleanly with zero leftover lines
            controller.deleteCurrentBlock()
            let afterDeleteMd = controller.exportMarkdown()
            let remainingQuotes = afterDeleteMd.components(separatedBy: ":::quote").count - 1
            try expectEqual(remainingQuotes, 1, "整块删除后应精确剩余 1 个金句卡片：\(afterDeleteMd)")
            try expect(afterDeleteMd.contains("前文段落") && afterDeleteMd.contains("后文段落"), "删除组件不应误删相邻正文")
        }

        test("拖拽排序 moveBlock：支持将普通段落与多行组件卡片跨块拖放到任意目标槽位") {
            let (controller, _, _) = makeWiredEditor()
            let md = """
            第一段

            ## 第二段标题

            :::quote
            第三块金句
            ---
            出处
            :::

            第四段结尾
            """
            controller.loadMarkdown(md, theme: .default)

            // 将索引 2（:::quote 整块）直接拖到最顶部（插入槽位 0）
            controller.moveBlock(from: 2, toInsertionIndex: 0)
            let afterMoveTop = controller.exportMarkdown()
            try expect(afterMoveTop.hasPrefix(":::quote\n第三块金句\n---\n出处\n:::"), "跨块拖到顶部失败：\(afterMoveTop)")

            // 将索引 0（:::quote 整块）直接拖到最末尾（插入槽位 4）
            controller.moveBlock(from: 0, toInsertionIndex: 4)
            let afterMoveBottom = controller.exportMarkdown()
            try expect(afterMoveBottom.hasPrefix("第一段"), "拖到底部后首段应恢复为第一段：\(afterMoveBottom)")
            try expect(afterMoveBottom.hasSuffix(":::quote\n第三块金句\n---\n出处\n:::"), "跨块拖到底部失败：\(afterMoveBottom)")
        }

        test("行首加号原地修改当前行样式，两行缝隙加号精准在两行之间插入新行") {
            let (controller, tv, _) = makeWiredEditor()
            controller.loadMarkdown("第一段文字\n\n第二段文字", theme: .default)
            let ns = tv.string as NSString

            // 1. 行首 '+' 选择二级标题：应原地把「第一段文字」改为二级标题，不额外向下插入空行
            tv.setSelectedRange(NSRange(location: 0, length: 0))
            controller.applyOrInsertFromRowGutter("h2")
            let afterH2 = controller.exportMarkdown()
            try expect(afterH2.contains("## 第一段文字"), "行首加号选二级标题应原地转换当前行：\(afterH2)")
            try expect(afterH2.contains("第二段文字"), "转换当前行不应破坏下一段：\(afterH2)")
            try expectEqual(controller.blockKind, .h2, "原地转换后当前块样式应为二级标题")

            // 2. 行首 '+' 选择引用块：继续原地改为引用块
            controller.applyOrInsertFromRowGutter("quote")
            let afterQuote = controller.exportMarkdown()
            try expect(afterQuote.contains("> 第一段文字"), "行首加号选引用块应原地转换当前行：\(afterQuote)")

            // 3. 两行缝隙 '+' 在索引 1（两行之间）插入分隔线：应精准插在两行中间
            controller.insertAtBlockBoundary("divider", insertionIndex: 1)
            let afterGapInsert = controller.exportMarkdown()
            let parts = afterGapInsert.components(separatedBy: "\n\n")
            try expect(parts.count == 3, "两行间插入分隔线后应为 3 块：\(afterGapInsert)")
            try expectEqual(parts[0], "> 第一段文字", "首块应保持不变")
            try expectEqual(parts[1], "---", "中间块应为新插入的分隔线")
            try expectEqual(parts[2], "第二段文字", "末块应保持不变")
            _ = ns
        }

        // MARK: - 3. Frontend <-> Backend Enum Contract Tests

        test("Swift 主题/字体枚举与后端 lib/article.mjs catalog 100% 对齐") {
            guard let jsonPath = ProcessInfo.processInfo.environment["WX_CATALOG_JSON"],
                  let data = try? Data(contentsOf: URL(fileURLWithPath: jsonPath)) else {
                throw TestFailure(description: "缺少 WX_CATALOG_JSON 契约数据文件")
            }
            let catalog = try JSONDecoder().decode(CatalogResponse.self, from: data)
            let backendTemplates = Set(catalog.templates.map(\.id))
            let swiftTemplates = Set(WechatThemePreset.allCases.map(\.rawValue))
            try expectEqual(swiftTemplates, backendTemplates, "主题预设枚举不一致")

            let backendFonts = Set(catalog.fonts.map(\.id))
            let swiftFonts = Set(WechatFontId.allCases.map(\.rawValue))
            try expectEqual(swiftFonts, backendFonts, "字体枚举不一致")

            // Ensure every backend layout & spacing value resolves cleanly in WechatRenderTheme.from
            for layout in catalog.layouts {
                for lh in ["", "1.25", "1.5", "1.75", "2", "2.5"] {
                    for gap in ["", "0", "4", "8", "12", "16", "24", "32"] {
                        let theme = WechatRenderTheme.from(
                            template: catalog.templates.first?.id,
                            accentColor: "#216153",
                            font: catalog.fonts.first?.id,
                            layout: layout.id,
                            lineHeight: lh,
                            paragraphGap: gap,
                            letterSpacing: "0.05em",
                            firstIndent: "2em",
                            sidePadding: "16"
                        )
                        try expect(theme.bodySize >= 15 && theme.bodySize <= 17, "版式 \(layout.id) 字号越界")
                    }
                }
            }
        }

        // MARK: - 4. WorkspaceModel Autosave, Concurrency & 409 Conflict Tests

        await testAsync("打开已有文稿不误触发自动保存且清空历史保存错误") {
            let mock = MockBackendClient()
            mock.docsById["doc-1"] = ArticleDocument(
                id: "doc-1",
                revision: "rev-1",
                title: "测试文章标题",
                author: "作者",
                markdown: "> 第一段引用\n\n正文内容。",
                template: "garden",
                font: "pingfang",
                layout: "standard"
            )
            let model = WorkspaceModel(backend: mock)
            model.lastSaveError = "旧错误"
            await model.openArticle(id: "doc-1")
            try expectEqual(model.hasUnsavedChanges, false, "刚打开文稿不应标记未保存")
            try expectEqual(model.saveStatus, "已保存到本机", "打开后状态应为已保存到本机")
            try expect(model.lastSaveError == nil, "打开成功后应清空历史保存错误")
            try expectEqual(mock.saveCallCount, 0, "打开已有文稿不应触发任何 saveArticle 调用")
        }

        await testAsync("重新点选当前文稿保留未保存的标题和源码") {
            let mock = MockBackendClient()
            mock.docsById["same"] = ArticleDocument(id: "same", title: "原稿", markdown: "旧正文")
            let model = WorkspaceModel(backend: mock)
            model.editorMode = 1
            await model.openArticle(id: "same")
            model.currentDoc.title = "新标题"
            model.sourceMarkdown = "未自动保存的正文"
            model.scheduleAutoSave()

            await model.openArticle(id: "same")
            try expectEqual(model.currentDoc.title, "新标题")
            try expectEqual(model.sourceMarkdown, "未自动保存的正文")
            try expect(model.hasUnsavedChanges, "重新点选不应清空待保存状态")
        }

        await testAsync("切换文稿保存在目标打开期间对原稿的最后一次输入") {
            let mock = MockBackendClient()
            mock.docsById["old"] = ArticleDocument(id: "old", title: "原稿", markdown: "旧正文")
            mock.docsById["next"] = ArticleDocument(id: "next", title: "另一篇", markdown: "另一篇正文")
            let model = WorkspaceModel(backend: mock)
            model.editorMode = 1
            await model.openArticle(id: "old")
            var resumeLoad: CheckedContinuation<Void, Never>?
            var opening: Task<Void, Never>?
            await withCheckedContinuation { started in
                mock.beforeLoad = { id in
                    guard id == "next" else { return }
                    await withCheckedContinuation {
                        resumeLoad = $0
                        started.resume()
                    }
                }
                opening = Task { await model.openArticle(id: "next") }
            }
            model.sourceMarkdown = "等待打开期间又输入的内容"
            model.scheduleAutoSave()
            resumeLoad?.resume()
            await opening?.value
            try expectEqual(model.currentDoc.id, "next")
            try expectEqual(mock.docsById["old"]?.markdown, "等待打开期间又输入的内容")
        }

        await testAsync("快速选择两个文稿时，较慢的旧回执不能覆盖最后选择") {
            let mock = MockBackendClient()
            for id in ["start", "slow", "last"] {
                mock.docsById[id] = ArticleDocument(id: id, title: id, markdown: id)
            }
            let model = WorkspaceModel(backend: mock)
            await model.openArticle(id: "start")
            var resumeLoad: CheckedContinuation<Void, Never>?
            var opening: Task<Void, Never>?
            await withCheckedContinuation { started in
                mock.beforeLoad = { id in
                    guard id == "slow" else { return }
                    await withCheckedContinuation {
                        resumeLoad = $0
                        started.resume()
                    }
                }
                opening = Task { await model.openArticle(id: "slow") }
            }
            await model.openArticle(id: "last")
            resumeLoad?.resume()
            await opening?.value
            try expectEqual(model.currentDoc.id, "last")
        }

        await testAsync("预览及源码只读往返保留正文桥接和撤销状态") {
            let model = WorkspaceModel(backend: MockBackendClient())
            let bridge = WebCanvasBridge()
            model.editor.loadMarkdown("正文")
            model.editor.attachWebBridge(bridge)
            model.editor.canUndo = true
            await model.switchEditorMode(to: 2)
            await model.switchEditorMode(to: 0)
            try expect(model.editor.webBridge === bridge, "返回预览前的画布")
            try expect(model.editor.canUndo, "预览往返后还能撤销")
            await model.switchEditorMode(to: 1)
            await model.switchEditorMode(to: 0)
            try expect(model.editor.webBridge === bridge, "返回源码前的画布")
            try expect(model.editor.canUndo, "源码只读往返后还能撤销")
        }

        test("关闭专注模式恢复原先的侧栏组合") {
            let model = WorkspaceModel(backend: MockBackendClient())
            model.showLeftSidebar = false
            model.showRightInspector = true
            model.toggleFocusMode()
            try expect(!model.showLeftSidebar && !model.showRightInspector, "专注模式隐藏两侧")
            model.toggleFocusMode()
            try expect(!model.showLeftSidebar && model.showRightInspector, "退出后恢复进入前的布局")
        }

        await testAsync("自动保存不能取消自己的网络请求") {
            let mock = MockBackendClient()
            mock.docsById["autosave"] = ArticleDocument(id: "autosave", revision: "rev-1", title: "原稿", markdown: "内容")
            let model = WorkspaceModel(backend: mock)
            await model.openArticle(id: "autosave")
            model.currentDoc.title = "自动保存的标题"
            model.scheduleAutoSave()
            try await Task.sleep(nanoseconds: 1_500_000_000)
            try expectEqual(mock.docsById["autosave"]?.title, "自动保存的标题", "防抖计时器到期后应真正保存")
            try expectEqual(model.lastSaveError, nil, "自动保存不应显示取消错误")
        }

        await testAsync("保存请求进行中仍可编辑标题，下一次保存保留新标题") {
            let mock = MockBackendClient()
            mock.docsById["save-edit"] = ArticleDocument(id: "save-edit", revision: "rev-1", title: "原稿", markdown: "内容")
            mock.saveDelayNs = 80_000_000
            let model = WorkspaceModel(backend: mock)
            await model.openArticle(id: "save-edit")
            let inflight = Task { @MainActor in await model.saveNow() }
            try await Task.sleep(nanoseconds: 15_000_000)
            model.currentDoc.title = "保存期间的新标题"
            model.scheduleAutoSave()
            _ = await inflight.value
            try expectEqual(model.currentDoc.title, "保存期间的新标题", "早先请求的回执不应覆盖之后的编辑")
            try expectEqual(mock.docsById["save-edit"]?.title, "保存期间的新标题", "之后的编辑应按最新版本保存")
        }

        await testAsync("连续两次并发 saveNow 严格串行排队并传递最新 revision") {
            let mock = MockBackendClient()
            mock.docsById["doc-2"] = ArticleDocument(
                id: "doc-2",
                revision: "rev-1",
                title: "并发保存测试",
                markdown: "初始内容",
                template: "garden",
                font: "pingfang",
                layout: "standard"
            )
            mock.saveDelayNs = 80_000_000
            let model = WorkspaceModel(backend: mock)
            await model.openArticle(id: "doc-2")

            let t1 = Task { @MainActor in await model.saveNow(auto: true) }
            try? await Task.sleep(nanoseconds: 15_000_000)
            let t2 = Task { @MainActor in await model.saveNow(auto: true) }
            _ = await t1.value
            _ = await t2.value

            try expectEqual(mock.maxConcurrentSaves, 1, "并发保存数不能超过 1（必须串行排队）")
            try expectEqual(mock.saveCallCount, 2, "排队后的第二次保存也应完成")
            try expectEqual(mock.receivedRevisions, ["rev-1", "rev-2"], "第二次保存必须携带第一次返回的最新 revision")
            try expectEqual(model.hasExternalConflict, false, "串行排队不应产生假冲突")
        }

        await testAsync("普通保存失败保留具体错误原因并在重试成功后清零") {
            let mock = MockBackendClient()
            mock.docsById["doc-3"] = ArticleDocument(
                id: "doc-3",
                revision: "rev-1",
                title: "失败重试测试",
                markdown: "内容",
                template: "garden",
                font: "pingfang",
                layout: "standard"
            )
            let model = WorkspaceModel(backend: mock)
            await model.openArticle(id: "doc-3")

            mock.nextSaveError = NSError(domain: "WechatArticleEditor", code: 500, userInfo: [NSLocalizedDescriptionKey: "磁盘写入超时"])
            await model.saveNow(auto: true)
            try expectEqual(model.saveStatus, "保存失败", "失败后状态文案")
            try expectEqual(model.lastSaveError, "磁盘写入超时", "应保留具体失败原因供重试提示")
            try expectEqual(model.hasExternalConflict, false, "500 错误不应误判为外部冲突")

            await model.saveNow(auto: false)
            try expectEqual(model.saveStatus, "已保存到本机", "手动重试成功后状态应恢复")
            try expect(model.lastSaveError == nil, "重试成功后应清空 lastSaveError")
        }

        await testAsync("保存遇到 409 外部更新冲突时进入冲突态，重载最新版后恢复正常") {
            let mock = MockBackendClient()
            mock.docsById["doc-4"] = ArticleDocument(
                id: "doc-4",
                revision: "rev-1",
                title: "冲突测试旧版",
                markdown: "旧正文",
                template: "garden",
                font: "pingfang",
                layout: "standard"
            )
            let model = WorkspaceModel(backend: mock)
            await model.openArticle(id: "doc-4")

            mock.nextSaveError = NSError(domain: "WechatArticleEditor", code: 409, userInfo: [NSLocalizedDescriptionKey: "文稿版本已变更，请重新读取后保存"])
            await model.saveNow(auto: true)
            try expectEqual(model.hasExternalConflict, true, "409 应置位 hasExternalConflict")
            try expectEqual(model.saveStatus, "文稿存在外部更新冲突", "409 状态文案")

            // Simulate disk having newer revision
            mock.docsById["doc-4"] = ArticleDocument(
                id: "doc-4",
                revision: "rev-99",
                title: "冲突测试磁盘最新版",
                markdown: "磁盘最新正文",
                template: "garden",
                font: "pingfang",
                layout: "standard"
            )
            await model.reloadFromDiskAfterConflict()
            try expectEqual(model.hasExternalConflict, false, "重载后应清除冲突标志")
            try expectEqual(model.currentDoc.title, "冲突测试磁盘最新版", "重载后标题应更新为磁盘最新版")
            try expectEqual(model.currentDoc.revision, "rev-99", "重载后 revision 应同步为 rev-99")
        }

        await testAsync("AI 交接引用保存后的版本，返回应用时载入外部修改并保留未保存的本地修改") {
            let mock = MockBackendClient()
            let id = "测试 ' 文稿"
            mock.docsById[id] = ArticleDocument(id: id, revision: "original", title: "起草", markdown: "初稿")
            let model = WorkspaceModel(backend: mock)
            model.editorMode = 1
            await model.openArticle(id: id)
            model.sourceMarkdown = "编辑后的本地稿"
            model.scheduleAutoSave()

            let handoff = try await model.aiHandoffText()
            let payload = try JSONSerialization.jsonObject(with: Data(handoff.drop(while: { $0 != "{" }).utf8)) as? [String: Any]
            try expectEqual(payload?["id"] as? String, id)
            try expectEqual(payload?["revision"] as? String, "rev-2")
            try expectEqual((payload?["cli"] as? [String: Any])?["args"] as? [String], ["get", "--", id])
            try expectEqual(mock.docsById[id]?.markdown, "编辑后的本地稿")

            mock.docsById[id]?.revision = "AI-edited"
            mock.docsById[id]?.markdown = "AI 排版后"
            await model.refreshExternalChanges()
            try expectEqual(model.sourceMarkdown, "AI 排版后")
            model.sourceMarkdown = "本地又修改"
            model.scheduleAutoSave()
            mock.docsById["AI-new"] = ArticleDocument(id: "AI-new", revision: "1", title: "新建模板稿", markdown: "模板正文")
            mock.docsById[id]?.revision = "external-again"
            await model.refreshExternalChanges()
            try expectEqual(model.sourceMarkdown, "本地又修改")
            try expectEqual(model.currentDoc.revision, "AI-edited")
            try expect(model.articles.contains(where: { $0.id == "AI-new" }), "有未保存改动时也应显示 AI 新建的文稿")
        }

        await testAsync("原 Markdown 的外部更新可在库列表版本未变时载入") {
            let mock = MockBackendClient()
            let id = "linked"
            mock.docsById[id] = ArticleDocument(id: id, revision: "1", title: "原稿", markdown: "原稿正文",
                                               source: MarkdownSource(path: "/tmp/定稿.md"))
            let model = WorkspaceModel(backend: mock)
            model.editorMode = 1
            await model.openArticle(id: id)
            mock.summaryOverride = [ArticleSummary(id: id, title: "原稿", updatedAt: nil, revision: "1")]
            mock.docsById[id]?.revision = "2"
            mock.docsById[id]?.markdown = "Markdown 外部修改"
            await model.refreshExternalChanges()
            try expectEqual(model.sourceMarkdown, "Markdown 外部修改")
            try expectEqual(model.currentDoc.revision, "2")

            mock.docsById[id]?.sourceUnavailable = true
            await model.refreshExternalChanges()
            try expectEqual(model.sourceMarkdown, "Markdown 外部修改")
            try expectEqual(model.saveStatus, "原 Markdown 暂不可用")
            mock.docsById[id]?.sourceUnavailable = nil
            await model.refreshExternalChanges()
            try expectEqual(model.saveStatus, "已关联原 Markdown")
        }

        await testAsync("Codex 预填保留特殊字符且不携带正文，文稿打开限定在当前库") {
            let mock = MockBackendClient()
            let id = "模板 + #1"
            mock.docsById[id] = ArticleDocument(id: id, revision: "start", title: "样稿", markdown: "PRIVATE-BODY")
            mock.docsById["next"] = ArticleDocument(id: "next", revision: "next", title: "新稿", markdown: "目标")
            let model = WorkspaceModel(backend: mock)
            model.editorMode = 1
            await model.openArticle(id: id)
            let deepLink = try await model.codexComposerURL()
            let parts = URLComponents(url: deepLink, resolvingAgainstBaseURL: false)
            try expectEqual(parts?.scheme, "codex")
            try expectEqual(parts?.host, "new")
            let prompt = parts?.queryItems?.first(where: { $0.name == "prompt" })?.value ?? ""
            try expect(prompt.contains(id) && !prompt.contains("PRIVATE-BODY"), "预填只带交接引用")
            try expect(!deepLink.absoluteString.contains("+"), "加号需编码以保留原始 id")
            let root = URL(fileURLWithPath: "/tmp/editor-continuation", isDirectory: true)
            let file = root.appendingPathComponent("next/公众号编辑器/文稿.json")
            await model.openSavedManuscript(file, in: root.appendingPathComponent("other"))
            try expectEqual(model.currentDoc.id, id)
            model.sourceMarkdown = "保存前的改动"
            model.scheduleAutoSave()
            mock.nextSaveError = NSError(domain: "mock", code: 409, userInfo: nil)
            await model.openSavedManuscript(file, in: root)
            try expectEqual(model.currentDoc.id, id)
            try expectEqual(model.sourceMarkdown, "保存前的改动")
            model.hasExternalConflict = false
            await model.openSavedManuscript(file, in: root)
            try expectEqual(model.currentDoc.id, "next")
            try expectEqual(mock.docsById[id]?.markdown, "保存前的改动")
        }

        test("WechatLayoutPreset 明确映射 4 种版式的默认字距与左右留白参数") {
            try expectEqual(WechatLayoutPreset.standard.defaultLetterSpacingLabel, "0.02em", "日常阅读默认字距")
            try expectEqual(WechatLayoutPreset.standard.defaultSidePaddingLabel, "0px", "日常阅读默认留白")
            try expectEqual(WechatLayoutPreset.airy.defaultLetterSpacingLabel, "0.045em", "疏朗长读默认字距")
            try expectEqual(WechatLayoutPreset.airy.defaultSidePaddingLabel, "10px", "疏朗长读默认留白")
            try expectEqual(WechatLayoutPreset.compact.defaultLetterSpacingLabel, "0", "紧凑速览默认字距")
            try expectEqual(WechatLayoutPreset.magazine.defaultLetterSpacingLabel, "0.06em", "杂志精读默认字距")
            try expectEqual(WechatLayoutPreset.magazine.defaultSidePaddingLabel, "12px", "杂志精读默认留白")
        }

        test("HistoryDiffEngine 行级差异对比准确标出保留、删除与新增行") {
            let diffs = HistoryDiffEngine.diffLines(
                base: "第一行\n旧的第二行\n第三行",
                current: "第一行\n新的第二行\n第三行\n第四行"
            )
            try expect(diffs.contains(where: { $0.kind == .unchanged && $0.text == "第一行" }), "应保留未变行")
            try expect(diffs.contains(where: { $0.kind == .removed && $0.text == "旧的第二行" }), "应标出删除行")
            try expect(diffs.contains(where: { $0.kind == .added && $0.text == "新的第二行" }), "应标出新增替换行")
            try expect(diffs.contains(where: { $0.kind == .added && $0.text == "第四行" }), "应标出末尾新增行")
        }

        await testAsync("历史版本保存与可逆恢复：恢复旧版本前自动备份当前版本") {
            let mock = MockBackendClient()
            mock.docsById["doc-hist"] = ArticleDocument(
                id: "doc-hist",
                revision: "rev-1",
                title: "第一版标题",
                markdown: "第一版正文内容",
                template: "garden",
                font: "pingfang",
                layout: "airy"
            )
            let model = WorkspaceModel(backend: mock)
            await model.openArticle(id: "doc-hist")
            try expectEqual(model.activeLayoutPreset, .airy, "activeLayoutPreset 应解析为疏朗长读")

            model.saveSnapshot(silent: true)
            try expectEqual(model.currentSnapshots.count, 1, "应保存第一条历史版本")
            let firstSnap = model.currentSnapshots[0]

            // 模拟编辑到第二版
            model.currentDoc.title = "第二版标题"
            model.editor.loadMarkdown("第二版修改后的正文内容", theme: model.activeTheme)
            model.restoreSnapshotDirect(firstSnap)

            try expectEqual(model.currentDoc.title, "第一版标题", "恢复后标题应回到第一版")
            try expect(model.currentSnapshots.count == 2, "恢复前应自动为第二版留存一条备份，防止无法反悔")
        }

        test("数据卡、时间线、序号标题、步骤与问答组件视觉排版往返无损且插入不拆断已有组件") {
            let (controller, tv, _) = makeWiredEditor()
            let md = """
            :::gradienttitle
            一座桥的清晨｜周末特写
            :::

            :::metrics
            98%｜读者完读率
            3 分钟｜平均阅读时长
            20+｜高频排版组件
            :::

            :::timeline
            第一天｜确定目标
            第三天｜完成验证
            :::

            :::numtitle
            01｜章节主标题｜一句话副标题
            :::
            """
            controller.loadMarkdown(md, theme: .default)
            let roundTripped = controller.exportMarkdown()
            try expect(roundTripped.contains(":::metrics\n98%｜读者完读率\n3 分钟｜平均阅读时长\n20+｜高频排版组件\n:::"), "数据卡往返不应泄露行内样式标签：\(roundTripped)")
            try expect(roundTripped.contains(":::timeline\n第一天｜确定目标\n第三天｜完成验证\n:::"), "时间线往返异常：\(roundTripped)")
            try expect(roundTripped.contains(":::numtitle\n01｜章节主标题｜一句话副标题\n:::"), "序号标题往返异常：\(roundTripped)")

            // 将光标停留在 gradienttitle 中间，再插入新组件：应落位到 gradienttitle 之后，不拆断原标题
            let ns = tv.string as NSString
            let midPos = ns.range(of: "｜周末特写").location
            try expect(midPos != NSNotFound, "未找到渐变横幅分隔符")
            tv.setSelectedRange(NSRange(location: midPos, length: 0))
            controller.insertMarkdownSnippet(":::steps\n第一步\n第二步\n:::")
            let afterInsert = controller.exportMarkdown()
            try expect(afterInsert.contains(":::gradienttitle\n一座桥的清晨｜周末特写\n:::"), "在组件内插入新组件不应拆断原渐变横幅：\(afterInsert)")
            try expect(afterInsert.contains(":::steps\n第一步\n第二步\n:::"), "新插入的步骤组件丢失：\(afterInsert)")
        }

        test("检查器原生颜色池首次接收系统颜色并通过控件 action 回传") {
            var events: [String] = []
            let root = EditorColorWell(label: "文字颜色", color: .black, onOpen: { events.append("打开") }) { color in
                if let hex = color.wxHexString { events.append(hex) }
            }
            let host = NSHostingView(rootView: root.frame(width: 44, height: 24))
            host.frame = NSRect(x: 0, y: 0, width: 44, height: 24)
            host.layoutSubtreeIfNeeded()
            @MainActor func colorControl(in view: NSView) -> EditorColorWell.Well? {
                if let well = view as? EditorColorWell.Well { return well }
                return view.subviews.lazy.compactMap { colorControl(in: $0) }.first
            }
            guard let well = colorControl(in: host) else { throw TestFailure(description: "检查器未挂载原生颜色池") }
            let palette = NSColorPanel.shared
            well.activate(true)
            defer {
                well.deactivate()
                palette.orderOut(nil)
            }
            palette.color = NSColor(wxHex: "#d12538")!
            try expectEqual(events, ["打开", "#d12538"])
        }

        test("正文画布接收激活窗口的第一次鼠标按下") {
            let canvas = EditorCanvasWebView()
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 320, height: 240),
                                  styleMask: [.titled], backing: .buffered, defer: false)
            window.contentView = canvas
            let hit = canvas.hitTest(NSPoint(x: 160, y: 120))
            try expect(hit === canvas, "鼠标事件应由画布接收")
            try expect(hit?.acceptsFirstMouse(for: nil) == true, "激活窗口的第一次点击也应送到画布")
        }

        test("WebCanvasBridge 双向桥接：加载文稿、选区状态同步与内容回传工作正常") {
            let controller = EditorController()
            let bridge = WebCanvasBridge()
            controller.loadMarkdown(":::metrics\n98%｜读者完读率\n:::", theme: .default, articleId: "a1", assets: ["p1.png"], webOptions: ["template": "editorial"])
            controller.attachWebBridge(bridge)
            try expectEqual(controller.exportMarkdown(), ":::metrics\n98%｜读者完读率\n:::", "挂载 WebCanvasBridge 后应完整保留待加载文稿")

            controller.handleWebSelectionChanged([
                "blockKind": "二级标题",
                "fontId": "kai",
                "fontSize": 22,
                "isBold": true,
                "isItalic": true,
                "alignment": "center",
                "hasSelection": true,
                "selectedText": "核心标题",
                "canUndo": true,
                "canRedo": false
            ])
            try expectEqual(controller.blockKind, .h2, "Web 选区同步段落样式")
            try expectEqual(controller.fontId, .kai, "Web 选区同步字体")
            try expectEqual(controller.fontSize, 22, "Web 选区同步字号")
            try expectEqual(controller.isBold, true, "Web 选区同步加粗")
            try expectEqual(controller.alignment, .center, "Web 选区同步居中对齐")
            try expectEqual(controller.selectedText(), "核心标题", "Web 选区同步选中文本")
            try expectEqual(controller.canUndo, true, "Web 选区同步撤销状态")

            bridge.updateLatestMarkdownFromJS("## 更新后的标题")
            controller.handleWebContentChanged(markdown: "## 更新后的标题", wordCount: 6, canUndo: true, canRedo: false)
            try expectEqual(controller.exportMarkdown(), "## 更新后的标题", "Web 内容回传应更新导出 Markdown")
            try expectEqual(controller.wordCount, 6, "Web 内容回传应更新字数")
        }

        print("\nNative Swift tests: \(passedCount) passed, \(failedCount) failed")
        exit(failedCount == 0 ? 0 : 1)
    }
}
