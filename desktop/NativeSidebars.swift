import AppKit
import SwiftUI
import UniformTypeIdentifiers

// MARK: - Left 5-Tab Sidebar (Apple Pages Aesthetic + Reliable Article Selection)

struct NativeLeftSidebar: View {
    @ObservedObject var model: WorkspaceModel

    @State private var docsSubTab: Int = 0       // 0 本机, 1 微信草稿箱, 2 已发表
    @State private var previewTemplate: ArticleTemplate?
    @State private var assetsSubTab = 0
    @State private var loadingAssetTabs: Set<Int> = []
    @State private var effectQuery: String = ""
    @State private var effectScope: String = "all"
    @State private var effectCategory: String = "all"
    @State private var accentHexInput: String = ""
    @State private var showNewSnippetForm: Bool = false
    @State private var newSnippetTitle: String = ""
    @State private var newSnippetBody: String = ""
    @State private var isAssetDropTargeted: Bool = false

    private let brandAccents: [(hex: String, name: String)] = [
        ("#216153", "青绿"), ("#0066cc", "科技蓝"), ("#c96c00", "琥珀橙"), ("#843c45", "人文红"),
        ("#6941c6", "暮紫"), ("#d9485f", "珊瑚粉"), ("#07c160", "微信绿"), ("#2c2c2e", "水墨黑")
    ]

    private let effectCategories: [(id: String, name: String)] = [
        ("all", "全部"), ("title", "标题"), ("card", "卡片"), ("image", "图片"),
        ("layout", "布局"), ("interact", "互动"), ("guide", "引导")
    ]

    private var leftTabHasSubTabs: Bool {
        model.leftTab == 1 || model.leftTab == 2 || model.leftTab == 3
    }

    var body: some View {
        VStack(spacing: 0) {
            PagesPillTabs(
                items: [(0, "大纲"), (1, "文稿"), (2, "模板"), (3, "素材"), (4, "收藏")],
                selection: $model.leftTab,
                useAmber: true,
                compact: true
            )
            .padding(.horizontal, 12)
            .padding(.top, 10)
            .padding(.bottom, leftTabHasSubTabs ? 4 : 10)

            if !leftTabHasSubTabs {
                Divider().opacity(0.6)
            }

            Group {
                switch model.leftTab {
                case 0: outlinePane
                case 1: docsPane
                case 2: stylesPane
                case 3: assetsPane
                default: snippetsPane
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(PagesTheme.sidebarSurface)
    }

    // MARK: - 1. Outline

    private var outlinePane: some View {
        Group {
            if model.editor.headings.isEmpty {
                VStack(spacing: 8) {
                    Spacer()
                    Image(systemName: "list.bullet.indent")
                        .font(.title2)
                        .foregroundStyle(.tertiary)
                    Text("添加标题后可在这里快速跳转")
                        .foregroundStyle(.secondary)
                        .font(.caption)
                    Spacer()
                }
            } else {
                VStack(spacing: 0) {
                    HStack {
                        Text("目录大纲")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text("\(model.editor.headings.count) 节")
                            .font(.system(size: 10.5))
                            .foregroundStyle(.tertiary)
                            .monospacedDigit()
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 10)
                    .padding(.bottom, 6)

                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 2) {
                            ForEach(model.editor.headings) { h in
                                let active = h.location == model.editor.activeHeadingLocation && model.editorMode == 0
                                Button {
                                    model.editor.scrollTo(location: h.location)
                                } label: {
                                    HStack(spacing: 7) {
                                        Circle()
                                            .fill(h.level == 1 ? PagesTheme.amber : (h.level == 2 ? Color.secondary.opacity(0.55) : Color.secondary.opacity(0.3)))
                                            .frame(width: h.level == 1 ? 5.5 : 4, height: h.level == 1 ? 5.5 : 4)
                                        Text(h.text)
                                            .font(.system(size: h.level == 1 ? 13 : (h.level == 2 ? 12.5 : 12), weight: h.level == 1 ? .semibold : (h.level == 2 ? .medium : .regular)))
                                            .foregroundStyle(h.level == 3 ? Color.secondary : Color.primary.opacity(0.9))
                                            .lineLimit(1)
                                        Spacer()
                                    }
                                    .padding(.leading, CGFloat((h.level - 1) * 14) + 10)
                                    .padding(.trailing, 10)
                                    .padding(.vertical, 6)
                                    .background(RoundedRectangle(cornerRadius: 6).fill(active ? PagesTheme.amberSoft : .clear))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.pagesHit)
                                .accessibilityAddTraits(active ? .isSelected : [])
                            }
                        }
                        .padding(.horizontal, 6)
                        .padding(.bottom, 14)
                    }
                }
            }
        }
    }

    // MARK: - 2. Docs (Local / WeChat Drafts / Published)

    private var docsPane: some View {
        VStack(spacing: 10) {
            PagesSubTabBar(
                items: [(0, "本机"), (1, "草稿箱"), (2, "已发表")],
                selection: $docsSubTab
            )
            .onChange(of: docsSubTab) { _, next in
                if next == 1 && model.cloudDrafts.isEmpty {
                    Task { await model.loadCloudDrafts(append: false) }
                } else if next == 2 && model.cloudPublished.isEmpty {
                    Task { await model.loadCloudPublished(append: false) }
                }
            }

            if docsSubTab == 0 {
                VStack(spacing: 7) {
                    HStack(spacing: 6) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 14)
                        TextField("搜索本机文稿…", text: $model.searchQuery)
                            .textFieldStyle(.plain)
                            .font(.system(size: 12))
                        if !model.searchQuery.isEmpty {
                            Button {
                                model.searchQuery = ""
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.pagesHit)
                        }
                    }
                    .padding(.leading, 9)
                    .padding(.trailing, 8)
                    .padding(.vertical, 5.5)
                    .background(RoundedRectangle(cornerRadius: 7).fill(PagesTheme.cardFill))
                    .overlay(RoundedRectangle(cornerRadius: 7).stroke(PagesTheme.hairline, lineWidth: 0.75))

                    HStack(spacing: 6) {
                        Button {
                            model.pickAndImportMarkdown()
                        } label: {
                            Label("导入", systemImage: "square.and.arrow.down")
                        }
                        .help("导入 Markdown 文稿及本地配图")

                        Button {
                            model.revealArticlesFolderInFinder(articleID: model.selectedArticleId)
                        } label: {
                            Label("打开文件夹", systemImage: "folder")
                        }
                        .help("在访达中定位原 Markdown 或打开文稿文件夹")

                        Spacer(minLength: 0)

                        Button {
                            Task { await model.createNewArticle() }
                        } label: {
                            Image(systemName: "plus")
                        }
                        .accessibilityLabel("新建文稿")
                        .help("新建文稿")
                    }
                    .editorActionStyle()
                    .controlSize(.small)
                }
                .padding(.horizontal, 12)

                ScrollView {
                    LazyVStack(spacing: 4) {
                        if model.filteredArticles.isEmpty {
                            Text(model.searchQuery.isEmpty ? "暂无本机文稿" : "未找到匹配的文稿")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .padding(.top, 36)
                        } else {
                            ForEach(model.filteredArticles) { item in
                                let isSelected = model.selectedArticleId == item.id
                                Button {
                                    Task { await model.openArticle(id: item.id) }
                                } label: {
                                    HStack(spacing: 9) {
                                        RoundedRectangle(cornerRadius: 1.5)
                                            .fill(isSelected ? PagesTheme.amber : Color.clear)
                                            .frame(width: 3, height: 24)
                                        Image(systemName: isSelected ? "doc.text.fill" : "doc.text")
                                            .font(.system(size: 13))
                                            .foregroundStyle(isSelected ? PagesTheme.amberText : .secondary)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(item.displayTitle)
                                                .font(.system(size: 12.5, weight: isSelected ? .semibold : .regular))
                                                .foregroundStyle(.primary)
                                                .lineLimit(1)
                                            Text(Self.articleSubtitle(item.updatedAt))
                                                .font(.system(size: 10.5))
                                                .foregroundStyle(.secondary)
                                                .lineLimit(1)
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .padding(.leading, 4)
                                    .padding(.trailing, 10)
                                    .padding(.vertical, 7)
                                    .background(
                                        RoundedRectangle(cornerRadius: 8)
                                            .fill(isSelected ? PagesTheme.amberSoft : Color.clear)
                                    )
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.pagesHit)
                                .contextMenu {
                                    Button("打开") { Task { await model.openArticle(id: item.id) } }
                                    Button("打开所在文件夹") { model.revealArticlesFolderInFinder(articleID: item.id) }
                                    Button("复制副本") { Task { await model.duplicateArticle(id: item.id, title: item.displayTitle) } }
                                    Divider()
                                    Button("删除文稿", role: .destructive) {
                                        Task { await model.deleteArticle(id: item.id, title: item.displayTitle) }
                                    }
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.bottom, 14)
                }
            } else if docsSubTab == 1 {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("微信草稿箱（\(model.cloudDraftTotal)）").font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            Button("刷新") { Task { await model.loadCloudDrafts(append: false) } }.editorActionStyle()
                        }
                        if let err = model.cloudDraftsError {
                            Text(err).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                        }
                        ForEach(model.cloudDrafts) { item in
                            VStack(alignment: .leading, spacing: 4) {
                                ForEach(item.articles) { art in
                                    Text(art.title ?? "未命名图文").font(.caption.weight(.semibold)).lineLimit(2)
                                    if let d = art.digest, !d.isEmpty {
                                        Text(d).font(.caption2).foregroundStyle(.secondary).lineLimit(2)
                                    }
                                }
                                if let mid = item.mediaId {
                                    HStack {
                                        Spacer()
                                        Button("删除云端草稿", role: .destructive) {
                                            Task { await model.deleteCloudDraft(mediaId: mid) }
                                        }
                                        .editorActionStyle()
                                    }
                                }
                            }
                            .padding(9)
                            .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                        }
                        if model.cloudDraftNextOffset != nil {
                            Button("查看更多草稿") { Task { await model.loadCloudDrafts(append: true) } }
                                .editorActionStyle()
                                .controlSize(.small)
                                .frame(maxWidth: .infinity)
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.bottom, 10)
                }
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("已发表文章（\(model.cloudPublishedTotal)）").font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            Button("刷新") { Task { await model.loadCloudPublished(append: false) } }.editorActionStyle()
                        }
                        if let err = model.cloudPublishedError {
                            Text(err).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                        }
                        ForEach(model.cloudPublished) { art in
                            VStack(alignment: .leading, spacing: 5) {
                                Text(art.title ?? "未命名文章").font(.caption.weight(.semibold)).lineLimit(2)
                                if let d = art.digest, !d.isEmpty {
                                    Text(d).font(.caption2).foregroundStyle(.secondary).lineLimit(2)
                                }
                                if let url = art.url, !url.isEmpty {
                                    HStack(spacing: 6) {
                                        Button("插入往期链接") {
                                            model.insertHyperlink(label: art.title ?? "往期文章", url: url)
                                            model.showToast("已插入往期文章链接")
                                        }
                                        .editorActionStyle()
                                        Button("复制链接") {
                                            NSPasteboard.general.clearContents()
                                            NSPasteboard.general.setString(url, forType: .string)
                                            model.showToast("已复制往期文章链接")
                                        }
                                        .editorActionStyle()
                                    }
                                }
                            }
                            .padding(9)
                            .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                        }
                        if model.cloudPublishedNextOffset != nil {
                            Button("查看更多已发表") { Task { await model.loadCloudPublished(append: true) } }
                                .editorActionStyle()
                                .controlSize(.small)
                                .frame(maxWidth: .infinity)
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.bottom, 10)
                }
            }
        }
    }

    // MARK: - 3. Templates / Effects / Skeletons

    private var stylesPane: some View {
        VStack(spacing: 10) {
            PagesSubTabBar(
                items: [(2, "整篇模板"), (1, "组件"), (0, "主题")],
                selection: $model.templateTab
            )

            if model.templateTab == 0 {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                PagesSectionHeader(title: "品牌主题色")
                                Button("恢复默认") {
                                    model.currentDoc.accentColor = ""
                                    accentHexInput = ""
                                    model.scheduleAutoSave()
                                    model.refreshPreviewIfVisible()
                                }
                                .editorActionStyle()
                            }
                            HStack(spacing: 6) {
                                ForEach(brandAccents, id: \.hex) { item in
                                    if let ns = NSColor(wxHex: item.hex) {
                                        let active = model.currentDoc.accentColor?.lowercased() == item.hex
                                        Button {
                                            model.currentDoc.accentColor = item.hex
                                            accentHexInput = item.hex.uppercased()
                                            model.scheduleAutoSave()
                                            model.refreshPreviewIfVisible()
                                        } label: {
                                            Circle()
                                                .fill(Color(nsColor: ns))
                                                .frame(width: 20, height: 20)
                                                .overlay(Circle().stroke(active ? Color.primary : Color.primary.opacity(0.15), lineWidth: active ? 2 : 0.6))
                                        }
                                        .buttonStyle(.pagesHit)
                                        .help(item.name)
                                    }
                                }
                            }
                            TextField("自定义 #RRGGBB", text: $accentHexInput)
                                .textFieldStyle(.roundedBorder)
                                .controlSize(.small)
                                .onAppear { accentHexInput = (model.currentDoc.accentColor ?? "").uppercased() }
                                .onChange(of: model.currentDoc.id) { _, _ in
                                    accentHexInput = (model.currentDoc.accentColor ?? "").uppercased()
                                }
                                .onChange(of: accentHexInput) { _, val in
                                    let cleaned = val.trimmingCharacters(in: .whitespaces)
                                    if cleaned.range(of: #"^#[0-9a-fA-F]{6}$"#, options: .regularExpression) != nil,
                                       cleaned.lowercased() != (model.currentDoc.accentColor ?? "").lowercased() {
                                        model.currentDoc.accentColor = cleaned.lowercased()
                                        model.scheduleAutoSave()
                                        model.refreshPreviewIfVisible()
                                    }
                                }
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            PagesSectionHeader(title: "默认字体与版式")
                            Picker("正文字体", selection: Binding(
                                get: { model.currentDoc.font ?? "sans" },
                                set: { model.currentDoc.font = $0; model.scheduleAutoSave(); model.refreshPreviewIfVisible() }
                            )) {
                                ForEach(WechatFontId.allCases) { f in Text(f.displayName).tag(f.rawValue) }
                            }
                            .controlSize(.small)

                            Picker("段落版式", selection: Binding(
                                get: { model.currentDoc.layout ?? "standard" },
                                set: { model.currentDoc.layout = $0; model.scheduleAutoSave(); model.refreshPreviewIfVisible() }
                            )) {
                                ForEach(WechatLayoutPreset.allCases) { lp in
                                    Text(lp.displayName).tag(lp.rawValue)
                                }
                            }
                            .controlSize(.small)
                        }

                        Divider()

                        VStack(alignment: .leading, spacing: 6) {
                            PagesSectionHeader(title: "整篇排版主题")
                            ForEach(WechatThemePreset.allCases) { theme in
                                let active = (model.currentDoc.template ?? "garden") == theme.rawValue
                                Button {
                                    model.currentDoc.template = theme.rawValue
                                    model.currentDoc.accentColor = ""
                                    accentHexInput = ""
                                    model.scheduleAutoSave()
                                    model.refreshPreviewIfVisible()
                                    model.showToast("已切换主题：\(theme.displayName)（\(theme.subtitle)）")
                                } label: {
                                    HStack(spacing: 10) {
                                        ThemeMiniPreview(theme: theme)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(theme.displayName)
                                                .font(.system(size: 12.5, weight: active ? .semibold : .regular))
                                                .foregroundStyle(.primary)
                                            Text(theme.subtitle)
                                                .font(.system(size: 10.5))
                                                .foregroundStyle(.secondary)
                                                .lineLimit(1)
                                        }
                                        Spacer()
                                        if active {
                                            Image(systemName: "checkmark")
                                                .font(.caption.weight(.bold))
                                                .foregroundStyle(PagesTheme.amberText)
                                        }
                                    }
                                    .padding(8)
                                    .background(RoundedRectangle(cornerRadius: 8).fill(active ? PagesTheme.amberSoft : PagesTheme.cardFill))
                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(active ? PagesTheme.amber.opacity(0.4) : PagesTheme.hairline, lineWidth: 0.75))
                                }
                                .buttonStyle(.pagesHit)
                            }
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.bottom, 12)
                }
            } else if model.templateTab == 1 {
                VStack(spacing: 8) {
                    HStack(spacing: 6) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 14)
                        TextField("搜索组件样式…", text: $effectQuery)
                            .textFieldStyle(.plain)
                            .font(.system(size: 12))
                        if !effectQuery.isEmpty {
                            Button {
                                effectQuery = ""
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.pagesHit)
                        }
                    }
                    .padding(.leading, 9)
                    .padding(.trailing, 8)
                    .padding(.vertical, 5.5)
                    .background(RoundedRectangle(cornerRadius: 7).fill(PagesTheme.cardFill))
                    .overlay(RoundedRectangle(cornerRadius: 7).stroke(PagesTheme.hairline, lineWidth: 0.75))
                    .padding(.horizontal, 10)

                    HStack(spacing: 6) {
                        Picker("", selection: $effectScope) {
                            Text("全部样式").tag("all")
                            Text("我的收藏").tag("favorite")
                            Text("最近使用").tag("recent")
                        }
                        .labelsHidden()
                        .controlSize(.small)
                        Spacer()
                        Text("\(filteredEffects.count) 款")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                    .padding(.horizontal, 10)

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 5) {
                            ForEach(effectCategories, id: \.id) { cat in
                                let active = effectCategory == cat.id
                                Button {
                                    effectCategory = cat.id
                                } label: {
                                    Text(cat.name)
                                        .font(.system(size: 11, weight: active ? .semibold : .regular))
                                        .foregroundStyle(active ? Color.white : Color.secondary)
                                        .padding(.horizontal, 8.5)
                                        .padding(.vertical, 4)
                                        .background(Capsule().fill(active ? PagesTheme.amber : PagesTheme.cardFill))
                                        .overlay(Capsule().stroke(active ? Color.clear : PagesTheme.hairline, lineWidth: 0.75))
                                }
                                .buttonStyle(.pagesHit)
                            }
                        }
                        .padding(.horizontal, 12)
                    }

                    ScrollView {
                        LazyVStack(spacing: 6) {
                            ForEach(filteredEffects) { eff in
                                let isFav = (model.prefs.favoriteEffects ?? []).contains(eff.id)
                                let themeAccent = Color(nsColor: model.activeTheme.accent)
                                let themeTint = Color(nsColor: model.activeTheme.tint)
                                HStack(alignment: .center, spacing: 8) {
                                    Button {
                                        model.insertCatalogEffect(eff)
                                    } label: {
                                        HStack(alignment: .center, spacing: 9) {
                                            EffectMiniPreview(effect: eff, accent: themeAccent, tint: themeTint)
                                            VStack(alignment: .leading, spacing: 2.5) {
                                                Text(eff.name)
                                                    .font(.system(size: 12.5, weight: .semibold))
                                                    .foregroundStyle(.primary)
                                                if let desc = eff.description, !desc.isEmpty {
                                                    Text(desc)
                                                        .font(.system(size: 10.5))
                                                        .foregroundStyle(.secondary)
                                                        .lineLimit(2)
                                                }
                                            }
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                        }
                                    }
                                    .buttonStyle(.pagesHit)

                                    Button {
                                        model.toggleFavoriteEffect(eff.id)
                                    } label: {
                                        Image(systemName: isFav ? "star.fill" : "star")
                                            .font(.caption)
                                            .foregroundStyle(isFav ? PagesTheme.amberText : .secondary.opacity(0.6))
                                    }
                                    .buttonStyle(.pagesHit)
                                }
                                .padding(9)
                                .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                                .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.bottom, 10)
                    }
                }
            } else {
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(model.catalog?.articleTemplates ?? []) { template in
                            Button {
                                previewTemplate = template
                            } label: {
                                HStack(spacing: 9) {
                                    if let theme = WechatThemePreset(rawValue: template.theme) {
                                        ThemeMiniPreview(theme: theme)
                                    }
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(template.name).font(.system(size: 12.5, weight: .semibold))
                                        Text(template.description).font(.caption).foregroundStyle(.secondary)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.secondary)
                                }
                                .padding(10)
                                .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                                .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                            }
                            .help("预览“\(template.name)”")
                            .buttonStyle(.pagesHit)
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.bottom, 10)
                }
            }
        }
        .sheet(item: $previewTemplate) { template in
            ArticleTemplateSheet(model: model, template: template)
        }
    }

    private func categoryColor(_ cat: String?) -> Color {
        switch cat {
        case "title": return PagesTheme.amber
        case "card": return PagesTheme.wechatGreen
        case "image": return Color.blue.opacity(0.75)
        case "layout": return Color.purple.opacity(0.75)
        case "interact": return Color.pink.opacity(0.75)
        default: return Color.secondary.opacity(0.45)
        }
    }

    private var filteredEffects: [CatalogEffect] {
        let all = model.catalog?.effects ?? []
        let source: [CatalogEffect]
        if effectScope == "recent" {
            let recents = model.prefs.recentEffects ?? []
            source = recents.compactMap { rid in all.first(where: { $0.id == rid }) }
        } else if effectScope == "favorite" {
            let favs = Set(model.prefs.favoriteEffects ?? [])
            source = all.filter { favs.contains($0.id) }
        } else {
            source = all
        }
        let q = effectQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return source.filter { eff in
            let catOk = effectCategory == "all" || eff.category == effectCategory
            let qOk = q.isEmpty || eff.name.lowercased().contains(q) || (eff.description ?? "").lowercased().contains(q) || eff.id.lowercased().contains(q)
            return catOk && qOk
        }
    }

    // MARK: - 4. Assets

    private var assetsPane: some View {
        VStack(spacing: 10) {
            PagesSubTabBar(
                items: [(0, "本机图片"), (1, "微信图片"), (2, "微信视频")],
                selection: $assetsSubTab
            )
            .onChange(of: assetsSubTab) { _, tab in
                if (tab == 1 && model.cloudMaterials.isEmpty) || (tab == 2 && model.cloudVideos.isEmpty) {
                    Task { await loadCloudAssets(tab: tab) }
                }
            }

            if assetsSubTab == 0 {
                let assets = model.currentDoc.assets ?? []
                HStack(spacing: 6) {
                    Text("\(assets.count) 张").font(.caption).foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                    if assets.count >= 2 {
                        Button("插图集") { model.insertAssetsAsGallery() }
                            .editorActionStyle()
                    }
                    Button("添加图片", systemImage: "plus") { model.pickAndUploadImage() }
                        .editorActionStyle()
                }
                .controlSize(.small)
                .padding(.horizontal, 12)

                if assets.isEmpty {
                    VStack(spacing: 6) {
                        Image(systemName: "photo.on.rectangle").font(.title2).foregroundStyle(.secondary)
                        Text(isAssetDropTargeted ? "松开以插入图片" : "暂无本机图片")
                            .font(.callout.weight(.medium))
                        Text("拖入图片，或在正文中粘贴截图")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        LazyVStack(spacing: 10) {
                            ForEach(assets, id: \.self) { name in
                                VStack(alignment: .leading, spacing: 6) {
                                    Button {
                                        model.insertExistingAsset(name)
                                    } label: {
                                        if let img = model.imageCache[name] {
                                            Color.clear.frame(height: 92)
                                                .overlay { Image(nsImage: img).resizable().scaledToFill() }
                                                .clipShape(RoundedRectangle(cornerRadius: 6))
                                        } else {
                                            RoundedRectangle(cornerRadius: 6)
                                                .fill(Color.secondary.opacity(0.12))
                                                .frame(height: 64)
                                                .overlay(Image(systemName: "photo").foregroundStyle(.secondary))
                                        }
                                    }
                                    .buttonStyle(.pagesHit)
                                    .help("点击直接插入正文")
                                    HStack {
                                        Text(name).font(.callout.weight(.medium)).lineLimit(1).truncationMode(.middle)
                                        Spacer()
                                        if model.currentDoc.cover == name {
                                            Text("封面")
                                                .font(.caption2.weight(.medium))
                                                .foregroundStyle(PagesTheme.amberText)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 1.5)
                                                .background(Capsule().fill(PagesTheme.amberSoft))
                                        }
                                    }
                                    HStack(spacing: 6) {
                                        Button("插正文") { model.insertExistingAsset(name) }.editorActionStyle().controlSize(.small)
                                        Button("设封面") { model.applyCover(name: name, crop: CoverCrop(wide: 50, square: 50)) }.editorActionStyle().controlSize(.small)
                                    }
                                }
                                .padding(8)
                                .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                                .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 10)
                    }
                }
            } else {
                let images = assetsSubTab == 1
                let count = images ? model.cloudMaterials.count : model.cloudVideos.count
                let error = images ? model.cloudMaterialsError : model.cloudVideosError
                let tab = assetsSubTab
                HStack(spacing: 6) {
                    Text(images ? "已载入 \(count) 张" : "已载入 \(count) 个")
                        .font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    if loadingAssetTabs.contains(tab) {
                        ProgressView().controlSize(.small).accessibilityLabel("正在获取微信素材")
                    }
                    Button("刷新", systemImage: "arrow.clockwise") {
                        Task { await loadCloudAssets(tab: tab) }
                    }
                    .editorActionStyle()
                    .controlSize(.small)
                    .disabled(loadingAssetTabs.contains(tab))
                }
                .padding(.horizontal, 12)

                if count == 0 && error == nil {
                    Text(loadingAssetTabs.contains(tab) ? "正在获取素材…" : (images ? "微信素材库暂无图片" : "微信素材库暂无视频"))
                        .font(.callout).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 8) {
                            if let error {
                                Text(error).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                            }
                            ForEach(images ? model.cloudMaterials : model.cloudVideos) { item in
                                cloudAssetCard(item, isVideo: !images)
                            }
                            if (images ? model.cloudMaterialNextOffset : model.cloudVideoNextOffset) != nil {
                                Button(images ? "载入更多图片" : "载入更多视频") {
                                    Task { await loadCloudAssets(tab: tab, append: true) }
                                }
                                .editorActionStyle()
                                .controlSize(.small)
                                .disabled(loadingAssetTabs.contains(tab))
                                .frame(maxWidth: .infinity)
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 10)
                    }
                }
            }
        }
        .overlay {
            if assetsSubTab == 0 && isAssetDropTargeted {
                RoundedRectangle(cornerRadius: 9).strokeBorder(PagesTheme.amber, style: StrokeStyle(lineWidth: 2, dash: [5, 3]))
                    .padding(4).allowsHitTesting(false)
            }
        }
        .onDrop(of: [.fileURL], isTargeted: $isAssetDropTargeted) { providers in
            assetsSubTab == 0 && handleDroppedImageProviders(providers)
        }
    }

    private func cloudAssetCard(_ item: WechatMaterialItem, isVideo: Bool) -> some View {
        let title = item.name.flatMap { $0.isEmpty ? nil : $0 } ?? (isVideo ? "未命名视频" : "未命名图片")
        let cover = isVideo ? (item.coverUrl.flatMap { $0.isEmpty ? nil : $0 } ?? item.url) : item.url
        return VStack(alignment: .leading, spacing: 7) {
            RoundedRectangle(cornerRadius: 6)
                .fill(PagesTheme.pillTrack)
                .aspectRatio(2.4, contentMode: .fit)
                .overlay {
                    AsyncImage(url: cover.flatMap(URL.init(string:))) { phase in
                        if let image = phase.image {
                            image.resizable().scaledToFit()
                        } else {
                            Image(systemName: isVideo ? "film" : "photo").foregroundStyle(.secondary)
                        }
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 6))
                .accessibilityHidden(true)
            Text(title).font(.callout.weight(.medium)).lineLimit(2)
            if isVideo, let description = item.description, !description.isEmpty {
                Text(description).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            HStack(spacing: 6) {
                if isVideo {
                    Button("插入视频") { model.insertWechatVideoBlock(item) }
                    if let id = item.vid.flatMap({ $0.isEmpty ? nil : $0 }) ?? item.mediaId, !id.isEmpty {
                        Button("复制 ID") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(id, forType: .string)
                            model.showToast("已复制视频 ID")
                        }
                    }
                } else if let url = item.url, !url.isEmpty {
                    Button("插入正文") {
                        Task { await model.importAndInsertCloudImage(urlString: url, suggestedName: item.name ?? "wechat-image.png") }
                    }
                    Button("复制链接") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(url, forType: .string)
                        model.showToast("已复制微信素材链接")
                    }
                }
            }
            .editorActionStyle()
            .controlSize(.small)
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
    }

    @MainActor private func loadCloudAssets(tab: Int, append: Bool = false) async {
        guard loadingAssetTabs.insert(tab).inserted else { return }
        defer { loadingAssetTabs.remove(tab) }
        if tab == 1 { await model.loadCloudMaterials(append: append) }
        else { await model.loadCloudVideos(append: append) }
    }

    private func handleDroppedImageProviders(_ providers: [NSItemProvider]) -> Bool {
        let exts: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif"]
        var accepted = false
        for p in providers {
            if p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                accepted = true
                p.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
                    let url: URL?
                    if let data = item as? Data {
                        url = URL(dataRepresentation: data, relativeTo: nil)
                    } else {
                        url = item as? URL
                    }
                    guard let fileURL = url, exts.contains(fileURL.pathExtension.lowercased()),
                          let bytes = try? Data(contentsOf: fileURL) else { return }
                    Task { @MainActor in
                        await model.uploadAndInsertImage(data: bytes, filename: fileURL.lastPathComponent, setAsCover: false)
                    }
                }
            }
        }
        return accepted
    }

    // MARK: - 5. Snippets

    private var snippetsPane: some View {
        let snippets = model.prefs.savedSnippets ?? []
        return VStack(spacing: 10) {
            HStack(spacing: 6) {
                Text("\(snippets.count) 个片段").font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                Button("收藏选区", systemImage: "bookmark") {
                    let sel = model.editor.selectedText().trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !sel.isEmpty else {
                        model.showToast("请先在正文中选中一段文字")
                        return
                    }
                    model.addSavedSnippet(title: String(sel.prefix(14)), body: sel)
                }
                .editorActionStyle()
                .controlSize(.small)

                Button("新建", systemImage: "plus") { showNewSnippetForm = true }
                    .editorActionStyle()
                    .controlSize(.small)
                    .disabled(showNewSnippetForm)
                    .help("新建收藏片段")
            }
            .padding(.top, 10)
            .padding(.horizontal, 12)

            if showNewSnippetForm {
                VStack(alignment: .leading, spacing: 6) {
                    TextField("名称（选填）", text: $newSnippetTitle)
                        .textFieldStyle(.roundedBorder)
                        .controlSize(.small)
                    TextEditor(text: $newSnippetBody)
                        .font(.caption)
                        .accessibilityLabel("片段内容")
                        .frame(height: 72)
                        .overlay(alignment: .topLeading) {
                            if newSnippetBody.isEmpty {
                                Text("片段内容").font(.caption).foregroundStyle(.tertiary)
                                    .padding(.horizontal, 5).padding(.top, 4).allowsHitTesting(false)
                            }
                        }
                        .overlay(RoundedRectangle(cornerRadius: 5).stroke(PagesTheme.hairline, lineWidth: 1))
                    HStack {
                        Spacer()
                        Button("取消") {
                            newSnippetTitle = ""
                            newSnippetBody = ""
                            showNewSnippetForm = false
                        }.editorActionStyle()
                        Button("保存片段") {
                            let b = newSnippetBody.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !b.isEmpty else { return }
                            let t = newSnippetTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                            model.addSavedSnippet(title: t.isEmpty ? "常用片段" : t, body: b)
                            newSnippetTitle = ""
                            newSnippetBody = ""
                            showNewSnippetForm = false
                        }
                        .editorActionStyle(prominent: true)
                        .disabled(newSnippetBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                    .controlSize(.small)
                }
                .padding(8)
                .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                .padding(.horizontal, 12)
            }

            if snippets.isEmpty && !showNewSnippetForm {
                VStack(spacing: 6) {
                    Spacer()
                    Image(systemName: "bookmark").font(.title2).foregroundStyle(.tertiary)
                    Text("尚无收藏片段").font(.callout.weight(.medium))
                    Text("选中正文即可收藏，点片段插入文稿")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 14)
                    Spacer()
                }
            } else {
                ScrollView {
                    LazyVStack(spacing: 6) {
                        ForEach(snippets) { sn in
                            HStack(alignment: .top, spacing: 6) {
                                Button {
                                    model.insertMarkdownBlock(sn.body)
                                    model.showToast("已插入片段「\(sn.title)」")
                                } label: {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(sn.title).font(.callout.weight(.semibold)).foregroundStyle(.primary).lineLimit(2)
                                        Text(sn.body.replacingOccurrences(of: "\n", with: " "))
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(2)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .buttonStyle(.pagesHit)
                                .help("插入片段「\(sn.title)」")

                                Menu {
                                    Button("删除片段", role: .destructive) { model.deleteSavedSnippet(id: sn.id) }
                                } label: {
                                    Image(systemName: "ellipsis.circle").frame(width: 24, height: 24)
                                }
                                .menuIndicator(.hidden)
                                .menuStyle(.borderlessButton)
                                .fixedSize()
                                .accessibilityLabel("片段操作")
                                .help("片段操作")
                            }
                            .padding(9)
                            .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.bottom, 10)
                }
            }
        }
    }

    private static func articleSubtitle(_ updatedAt: String?) -> String {
        guard let raw = updatedAt?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return "本机文稿"
        }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = iso.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
        guard let date else { return "本机文稿" }
        let fmt = DateFormatter()
        fmt.dateFormat = "MM-dd HH:mm"
        return "更新于 " + fmt.string(from: date)
    }
}

// MARK: - Right Inspector (Apple Pages Style: Segmented Top Tabs + Clean Sub-Tabs + Precision Steppers)

struct NativeRightInspector: View {
    @ObservedObject var model: WorkspaceModel
    @ObservedObject var editor: EditorController
    @State private var formatSubTab: Int = 0   // 0 = 样式, 1 = 布局, 2 = 插入
    @State private var selectedBgColor: Color = Color(red: 1.0, green: 0.94, blue: 0.65)

    private let textSwatches: [String] = ["#293d37", "#216153", "#0066cc", "#843c45", "#c96c00", "#d9485f"]
    private let bgSwatches: [String] = ["#fff2a6", "#e8f5ee", "#e8f1fb", "#fceaea", "#f3ecff"]

    var body: some View {
        VStack(spacing: 0) {
            PagesPillTabs(
                items: [(0, "格式"), (1, "文稿")],
                selection: $model.rightTab,
                useAmber: true,
                compact: false
            )
            .padding(.horizontal, 12)
            .padding(.top, 10)
            .padding(.bottom, model.rightTab == 0 ? 4 : 10)

            if model.rightTab == 0 {
                PagesSubTabBar(
                    items: [(0, "样式"), (1, "布局"), (2, "插入")],
                    selection: $formatSubTab
                )
            } else {
                Divider().opacity(0.6)
            }

            ScrollView {
                if model.rightTab == 0 {
                    formatBody
                } else {
                    documentBody
                }
            }
        }
        .background(PagesTheme.sidebarSurface)
    }

    private var formatBody: some View {
        VStack(alignment: .leading, spacing: 14) {
            if model.editorMode != 0 {
                HStack(spacing: 6) {
                    Text(model.editorMode == 1 ? "源码模式下格式面板暂停" : "预览模式下格式面板暂停")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("切回编辑") {
                        Task { await model.switchEditorMode(to: 0) }
                    }
                    .editorActionStyle()
                }
                .padding(8)
                .background(RoundedRectangle(cornerRadius: 7).fill(PagesTheme.amberSoft))
            }

            Group {
                switch formatSubTab {
                case 0: styleSubTab
                case 1: layoutSubTab
                default: insertSubTab
                }
            }
            .disabled(model.editorMode != 0)
        }
        .padding(14)
    }

    // MARK: Format -> 样式

    private var styleSubTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 7) {
                PagesSectionHeader(title: "段落样式")
                PagesParagraphStyleMenu(editor: editor)
                    .disabled(model.editorMode != 0)
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 9) {
                PagesSectionHeader(title: "字体")
                Picker("字体", selection: Binding(
                    get: { editor.fontId },
                    set: { editor.applyFont($0) }
                )) {
                    ForEach(WechatFontId.allCases) { f in
                        Text(f.displayName).tag(f)
                    }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .buttonStyle(.borderless)
                .padding(.horizontal, 10)
                .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.pillTrack))

                HStack(spacing: 8) {
                    Text("字号")
                        .font(.system(size: 12))
                        .foregroundStyle(.primary.opacity(0.85))
                    Spacer()
                    PagesStepperControl(
                        valueText: "\(Int(round(editor.fontSize))) pt",
                        canDecrement: editor.fontSize > 12,
                        canIncrement: editor.fontSize < 36,
                        onDecrement: { editor.stepFontSize(-1) },
                        onIncrement: { editor.stepFontSize(1) }
                    )
                }

                HStack(spacing: 2) {
                    formatButton("加粗", icon: "bold", active: editor.isBold) { editor.toggleBold() }
                    formatButton("斜体", icon: "italic", active: editor.isItalic) { editor.toggleItalic() }
                    formatButton("下划线", icon: "underline", active: editor.isUnderline) { editor.toggleUnderline() }
                    formatButton("删除线", icon: "strikethrough", active: editor.isStrike) { editor.toggleStrike() }
                }
                .padding(3)
                .background(Capsule().fill(PagesTheme.pillTrack))

                HStack(spacing: 6) {
                    Button {
                        model.showHyperlinkSheet = true
                    } label: {
                        Label("链接", systemImage: "link").font(.system(size: 11.5)).frame(maxWidth: .infinity)
                    }
                    .editorActionStyle()
                    .controlSize(.small)

                    Label(editor.formatPainterLocked ? "连刷中" : "格式刷", systemImage: editor.formatPainterLocked ? "paintbrush.fill" : "paintbrush")
                        .font(.system(size: 11.5))
                        .foregroundStyle(editor.formatPainterActive ? Color.black.opacity(0.85) : Color.primary)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 26)
                        .background(Capsule().fill(editor.formatPainterActive ? PagesTheme.amber : PagesTheme.pillTrack))
                        .contentShape(Rectangle())
                        .onTapGesture(count: 2) {
                            editor.toggleFormatPainter(locked: true)
                            if editor.formatPainterLocked {
                                model.showToast("格式刷已锁定连刷（按 Esc 退出）")
                            }
                        }
                        .onTapGesture(count: 1) {
                            editor.toggleFormatPainter(locked: false)
                        }
                        .help("单击刷一次，双击锁定连刷（⌘⌥C 复制格式 / ⌘⌥V 粘贴格式）")

                    Button {
                        editor.clearFormatting()
                    } label: {
                        Image(systemName: "eraser").font(.system(size: 11.5))
                    }
                    .editorActionStyle()
                    .controlSize(.small)
                    .help("清除格式")
                }
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 9) {
                PagesSectionHeader(title: "颜色")
                HStack {
                    Text("文字颜色").font(.system(size: 12))
                    Spacer()
                    EditorColorWell(label: "文字颜色", color: NSColor(editor.textColor),
                                    onOpen: { editor.webBridge?.beginColorPicking() },
                                    onChange: { editor.applyTextColor(native: $0) })
                        .frame(width: 44, height: 24)
                    Button("存色", systemImage: "plus") {
                        if let hex = NSColor(editor.textColor).wxHexString {
                            model.addCustomColor(hex)
                        }
                    }
                    .editorActionStyle()
                    .help("将当前文字颜色存入自存色卡")
                }
                HStack(spacing: 5) {
                    ForEach(textSwatches, id: \.self) { hex in
                        if let ns = NSColor(wxHex: hex) {
                            Button {
                                let c = Color(nsColor: ns)
                                editor.applyTextColor(c)
                            } label: {
                                Circle()
                                    .fill(Color(nsColor: ns))
                                    .frame(width: 18, height: 18)
                                    .overlay(Circle().stroke(Color.primary.opacity(0.14), lineWidth: 0.6))
                                    .frame(width: 24, height: 24)
                                    .overlay(Circle().strokeBorder(NSColor(editor.textColor).wxHexString == hex && editor.textColor != .clear ? Color.primary : .clear, lineWidth: 1.5))
                            }
                            .buttonStyle(.pagesHit)
                            .accessibilityLabel("文字颜色 " + hex)
                            .help("文字颜色 " + hex)
                        }
                    }
                    Spacer()
                }
                if let customColors = model.prefs.customColors, !customColors.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(customColors, id: \.self) { hex in
                                if let ns = NSColor(wxHex: hex) {
                                    Button {
                                        let c = Color(nsColor: ns)
                                        editor.applyTextColor(c)
                                    } label: {
                                        Circle()
                                            .fill(Color(nsColor: ns))
                                            .frame(width: 16, height: 16)
                                            .overlay(Circle().stroke(PagesTheme.amber.opacity(0.6), lineWidth: 0.8))
                                    }
                                    .buttonStyle(.pagesHit)
                                    .help("自存色 \(hex.uppercased())（右键移除）")
                                    .contextMenu {
                                        Button("移除自存色", role: .destructive) { model.removeCustomColor(hex) }
                                    }
                                }
                            }
                        }
                    }
                }

                HStack {
                    Text("文字底色").font(.system(size: 12))
                    Spacer()
                    EditorColorWell(label: "文字底色", color: NSColor(editor.bgColor == .clear ? selectedBgColor : editor.bgColor),
                                    onOpen: { editor.webBridge?.beginColorPicking() }) { next in
                        selectedBgColor = Color(nsColor: next)
                        editor.applyBgColor(native: next)
                    }
                    .frame(width: 44, height: 24)
                    Button("清除") { editor.applyBgColor(nil) }.editorActionStyle()
                }
                HStack(spacing: 5) {
                    ForEach(bgSwatches, id: \.self) { hex in
                        if let ns = NSColor(wxHex: hex) {
                            Button {
                                let c = Color(nsColor: ns)
                                selectedBgColor = c
                                editor.applyBgColor(c)
                            } label: {
                                Circle()
                                    .fill(Color(nsColor: ns))
                                    .frame(width: 18, height: 18)
                                    .overlay(Circle().stroke(Color.primary.opacity(0.14), lineWidth: 0.6))
                                    .frame(width: 24, height: 24)
                                    .overlay(Circle().strokeBorder(NSColor(editor.bgColor).wxHexString == hex && editor.bgColor != .clear ? Color.primary : .clear, lineWidth: 1.5))
                            }
                            .buttonStyle(.pagesHit)
                            .accessibilityLabel("文字底色 " + hex)
                            .help("文字底色 " + hex)
                        }
                    }
                    Spacer()
                }
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    PagesSectionHeader(title: "常用样式预设")
                    Button("存当前样式", systemImage: "plus") {
                        model.addCustomPreset(name: "")
                    }
                    .editorActionStyle()
                }
                let presets = model.prefs.customPresets ?? []
                if presets.isEmpty {
                    Text("选中已调好字体与颜色的文字，点「存当前样式」即可一键复用")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                        ForEach(presets) { pr in
                            Button {
                                editor.applyCustomPreset(pr)
                            } label: {
                                HStack(spacing: 4) {
                                    if let hex = pr.color, let ns = NSColor(wxHex: hex) {
                                        Circle().fill(Color(nsColor: ns)).frame(width: 8, height: 8)
                                    }
                                    Text(pr.name).font(.caption).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 5)
                                .padding(.horizontal, 6)
                                .background(RoundedRectangle(cornerRadius: 6).fill(PagesTheme.cardFill))
                                .overlay(RoundedRectangle(cornerRadius: 6).stroke(PagesTheme.hairline, lineWidth: 0.75))
                            }
                            .buttonStyle(.pagesHit)
                            .contextMenu {
                                Button("删除预设", role: .destructive) { model.removeCustomPreset(id: pr.id) }
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: Format -> 布局

    private var layoutSubTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                PagesSectionHeader(title: "对齐方式")
                HStack(spacing: 2) {
                    formatButton("左对齐", icon: "text.alignleft", active: editor.alignment == .left) { editor.applyAlignment(.left) }
                    formatButton("居中对齐", icon: "text.aligncenter", active: editor.alignment == .center) { editor.applyAlignment(.center) }
                    formatButton("右对齐", icon: "text.alignright", active: editor.alignment == .right) { editor.applyAlignment(.right) }
                    formatButton("两端对齐", icon: "text.justify", active: editor.alignment == .justified) { editor.applyAlignment(.justified) }
                }
                .padding(3)
                .background(Capsule().fill(PagesTheme.pillTrack))
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 8) {
                PagesSectionHeader(title: "列表与段落")
                HStack(spacing: 6) {
                    Button { editor.applyBlockKind(.bulletList) } label: {
                        Label("项目符号", systemImage: "list.bullet").frame(maxWidth: .infinity)
                    }
                    Button { editor.applyBlockKind(.orderedList) } label: {
                        Label("分级编号", systemImage: "list.number").frame(maxWidth: .infinity)
                    }
                }
                .editorActionStyle()
                .controlSize(.small)

                HStack(spacing: 6) {
                    Button { editor.moveCurrentParagraph(up: true) } label: {
                        Label("上移段落", systemImage: "arrow.up").frame(maxWidth: .infinity)
                    }
                    .help("将当前段落上移一位（⌥⌘↑）")
                    Button { editor.moveCurrentParagraph(up: false) } label: {
                        Label("下移段落", systemImage: "arrow.down").frame(maxWidth: .infinity)
                    }
                    .help("将当前段落下移一位（⌥⌘↓）")
                }
                .editorActionStyle()
                .controlSize(.small)
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 9) {
                PagesSectionHeader(title: "间距与缩进")

                let lineHeightSteps: [(label: String, pt: CGFloat)] = [
                    ("1.25 倍", 4), ("1.5 倍", 7), ("1.75 倍", 10), ("2.0 倍", 14), ("2.5 倍", 20)
                ]
                let curLineIdx = lineHeightSteps.indices.min(by: {
                    abs(lineHeightSteps[$0].pt - editor.lineSpacing) < abs(lineHeightSteps[$1].pt - editor.lineSpacing)
                }) ?? 2
                HStack {
                    Text("行间距").font(.system(size: 12))
                    Spacer()
                    PagesStepperControl(
                        valueText: lineHeightSteps[curLineIdx].label,
                        canDecrement: curLineIdx > 0,
                        canIncrement: curLineIdx < lineHeightSteps.count - 1,
                        onDecrement: {
                            let target = lineHeightSteps[max(0, curLineIdx - 1)]
                            editor.applyLineSpacing(target.pt)
                        },
                        onIncrement: {
                            let target = lineHeightSteps[min(lineHeightSteps.count - 1, curLineIdx + 1)]
                            editor.applyLineSpacing(target.pt)
                        }
                    )
                }

                let paraGapSteps: [CGFloat] = [0, 4, 8, 12, 16, 24, 32]
                let curGapIdx = paraGapSteps.indices.min(by: {
                    abs(paraGapSteps[$0] - editor.paragraphSpacing) < abs(paraGapSteps[$1] - editor.paragraphSpacing)
                }) ?? 4
                HStack {
                    Text("段后距").font(.system(size: 12))
                    Spacer()
                    PagesStepperControl(
                        valueText: "\(Int(paraGapSteps[curGapIdx])) px",
                        canDecrement: curGapIdx > 0,
                        canIncrement: curGapIdx < paraGapSteps.count - 1,
                        onDecrement: {
                            model.editor.applyParagraphSpacing(paraGapSteps[max(0, curGapIdx - 1)])
                        },
                        onIncrement: {
                            model.editor.applyParagraphSpacing(paraGapSteps[min(paraGapSteps.count - 1, curGapIdx + 1)])
                        }
                    )
                }

                let lp = model.activeLayoutPreset
                docPickerRow("字距", selection: Binding(
                    get: { model.currentDoc.letterSpacing ?? "" },
                    set: { model.currentDoc.letterSpacing = $0; model.scheduleAutoSave(); model.refreshPreviewIfVisible() }
                )) {
                    Text("默认 (\(lp.defaultLetterSpacingLabel))").tag("")
                    Text("紧密 (0)").tag("0")
                    Text("标准 (0.05em)").tag("0.05em")
                    Text("微宽 (0.1em)").tag("0.1em")
                    Text("舒展 (0.15em)").tag("0.15em")
                    Text("宽裕 (0.2em)").tag("0.2em")
                }

                docPickerRow("组件输出", selection: Binding(
                    get: { model.currentDoc.outputMode ?? "" },
                    set: { model.currentDoc.outputMode = $0; model.scheduleAutoSave(); model.refreshPreviewIfVisible() }
                )) {
                    Text("原版互动").tag("")
                    Text("静态兼容").tag("static")
                }
                .help("静态兼容会直接列出答案和每张配图。详情卡在两种模式下都显示全文。")

                docPickerRow("首行缩进", selection: Binding(
                    get: { model.currentDoc.firstIndent ?? "" },
                    set: { model.currentDoc.firstIndent = $0; model.scheduleAutoSave(); model.refreshPreviewIfVisible() }
                )) {
                    Text("无缩进").tag("")
                    Text("首行缩进 2 字").tag("2em")
                }

                docPickerRow("左右留白", selection: Binding(
                    get: { model.currentDoc.sidePadding ?? "" },
                    set: { model.currentDoc.sidePadding = $0; model.scheduleAutoSave(); model.refreshPreviewIfVisible() }
                )) {
                    Text("默认 (\(lp.defaultSidePaddingLabel))").tag("")
                    Text("紧凑 8px").tag("8")
                    Text("标准 16px").tag("16")
                    Text("宽敞 24px").tag("24")
                    Text("杂志 32px").tag("32")
                }
            }
        }
    }

    // MARK: Format -> 插入

    private var insertSubTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                PagesSectionHeader(title: "常用结构")
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                    insertTile(icon: "tablecells", title: "插入表格") {
                        model.insertMarkdownBlock("| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |")
                    }
                    insertTile(icon: "chevron.left.forwardslash.chevron.right", title: "代码块") {
                        model.insertMarkdownBlock("```\n代码示例\n```")
                    }
                    insertTile(icon: "minus", title: "分隔线") {
                        model.insertMarkdownBlock("---")
                    }
                    insertTile(icon: "square.grid.2x2", title: "更多组件…") {
                        model.openComponentLibrary()
                    }
                }
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 8) {
                PagesSectionHeader(title: "公众号原生组件")
                Button {
                    model.showWechatToolsSheet = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "sparkles")
                            .font(.system(size: 12))
                            .foregroundStyle(PagesTheme.amberText)
                        Text("投票 / 视频号 / 小程序插入指引…")
                            .font(.system(size: 12))
                            .foregroundStyle(.primary)
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                }
                .buttonStyle(.pagesHit)
            }

            Text("提示：在正文新行输入 / 可随时唤出快捷插入菜单。")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
    }

    private func insertTile(icon: String, title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(PagesTheme.amberText)
                Text(title)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.primary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
        }
        .buttonStyle(.pagesHit)
    }

    private func formatButton(_ label: String, icon: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(active ? PagesTheme.amberText : Color.primary)
                .frame(maxWidth: .infinity, minHeight: 26)
                .background(Capsule().fill(active ? PagesTheme.cardFill : Color.clear))
                .overlay(Capsule().strokeBorder(active ? PagesTheme.amberText.opacity(0.55) : .clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.pagesHit)
        .accessibilityLabel(label)
        .accessibilityAddTraits(active ? .isSelected : [])
        .help(label)
    }

    private var documentBody: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    PagesSectionHeader(title: "封面与推送卡片")
                    Button("选择 / 裁剪") { model.showCoverSheet = true }.editorActionStyle()
                }

                VStack(spacing: 6) {
                    if let cover = model.currentDoc.cover, !cover.isEmpty, let img = model.imageCache[cover] {
                        CroppedCoverView(image: img, aspectRatio: 2.35, positionPercent: model.currentDoc.coverCrop?.wide ?? 50)
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                        HStack(spacing: 8) {
                            Text(model.currentDoc.title.isEmpty ? "未命名文章" : model.currentDoc.title)
                                .font(.caption.weight(.medium))
                                .lineLimit(2)
                            Spacer()
                            CroppedCoverView(image: img, aspectRatio: 1.0, positionPercent: model.currentDoc.coverCrop?.square ?? 50)
                                .frame(width: 42, height: 42)
                                .clipShape(RoundedRectangle(cornerRadius: 4))
                        }
                    } else {
                        Button {
                            model.showCoverSheet = true
                        } label: {
                            VStack(spacing: 4) {
                                Image(systemName: "photo.badge.plus").foregroundStyle(.secondary)
                                Text("点击设置 2.35:1 与 1:1 封面").font(.caption2).foregroundStyle(.secondary)
                            }
                            .frame(maxWidth: .infinity, minHeight: 74)
                            .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
                        }
                        .buttonStyle(.pagesHit)
                    }
                }
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 8) {
                PagesSectionHeader(title: "公众号推送设置")

                TextField("作者署名", text: Binding(
                    get: { model.currentDoc.author ?? "" },
                    set: {
                        guard $0 != (model.currentDoc.author ?? "") else { return }
                        model.currentDoc.author = $0
                        model.scheduleAutoSave()
                    }
                ))
                .textFieldStyle(.roundedBorder)
                .controlSize(.small)

                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("文章摘要").font(.caption2).foregroundStyle(.secondary)
                        Spacer()
                        Text("\((model.currentDoc.digest ?? "").count) / 120")
                            .font(.caption2)
                            .foregroundStyle((model.currentDoc.digest ?? "").count > 120 ? .red : .secondary)
                            .monospacedDigit()
                    }
                    TextEditor(text: Binding(
                        get: { model.currentDoc.digest ?? "" },
                        set: {
                            let clipped = String($0.prefix(120))
                            guard clipped != (model.currentDoc.digest ?? "") else { return }
                            model.currentDoc.digest = clipped
                            model.scheduleAutoSave()
                        }
                    ))
                    .font(.caption)
                    .frame(height: 62)
                    .padding(3)
                    .background(Color(nsColor: .textBackgroundColor))
                    .overlay(RoundedRectangle(cornerRadius: 5).stroke(PagesTheme.hairline, lineWidth: 1))
                }

                TextField("阅读原文链接（https://）", text: Binding(
                    get: { model.currentDoc.sourceUrl ?? "" },
                    set: {
                        guard $0 != (model.currentDoc.sourceUrl ?? "") else { return }
                        model.currentDoc.sourceUrl = $0
                        model.scheduleAutoSave()
                    }
                ))
                .textFieldStyle(.roundedBorder)
                .controlSize(.small)

                docPickerRow("留言权限", selection: Binding(
                    get: { model.currentDoc.comments ?? "" },
                    set: { model.currentDoc.comments = $0; model.scheduleAutoSave() }
                )) {
                    Text("关闭留言").tag("")
                    Text("所有人可留言").tag("all")
                    Text("仅粉丝可留言").tag("fans")
                }
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    PagesSectionHeader(title: "固定尾注模板")
                    Button("追加到文末") { model.appendFooterTemplate() }.editorActionStyle()
                }
                TextEditor(text: Binding(
                    get: { model.prefs.footerTemplate ?? "" },
                    set: { model.updateFooterTemplate($0) }
                ))
                .font(.caption)
                .frame(height: 58)
                .padding(3)
                .background(Color(nsColor: .textBackgroundColor))
                .overlay(RoundedRectangle(cornerRadius: 5).stroke(PagesTheme.hairline, lineWidth: 1))
            }

            Divider().opacity(0.55)

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    PagesSectionHeader(title: "历史记录")
                    Button("存版本") { model.saveSnapshot(silent: false) }.editorActionStyle()
                    Button("全部…") { model.showHistorySheet = true }.editorActionStyle()
                }
                let snaps = model.currentSnapshots
                if snaps.isEmpty {
                    Text("保存或编辑过程中会自动留存历史版本，随时可对比与回滚")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(snaps.prefix(3)) { snap in
                        Button {
                            model.showHistorySheet = true
                        } label: {
                            HStack {
                                Text("\(snap.title)（\(snap.words)字）").lineLimit(1)
                                Spacer()
                                Text(Self.formatTime(snap.at)).foregroundStyle(.secondary)
                            }
                            .font(.caption2)
                            .padding(.vertical, 5)
                            .padding(.horizontal, 7)
                            .background(RoundedRectangle(cornerRadius: 6).fill(PagesTheme.cardFill))
                            .overlay(RoundedRectangle(cornerRadius: 6).stroke(PagesTheme.hairline, lineWidth: 0.75))
                        }
                        .buttonStyle(.pagesHit)
                    }
                    Button {
                        model.showHistorySheet = true
                    } label: {
                        HStack {
                            Image(systemName: "clock.arrow.circlepath")
                                .font(.system(size: 11))
                                .foregroundStyle(PagesTheme.amberText)
                            Text("打开时间轴对比与恢复（共 \(snaps.count) 个版本）")
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(.primary)
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.system(size: 9.5, weight: .semibold))
                                .foregroundStyle(.tertiary)
                        }
                        .padding(.vertical, 6)
                        .padding(.horizontal, 8)
                        .background(RoundedRectangle(cornerRadius: 6).fill(PagesTheme.amberSoft))
                    }
                    .buttonStyle(.pagesHit)
                }
            }
        }
        .padding(14)
    }

    private func docPickerRow<Content: View>(_ label: String, selection: Binding<String>, @ViewBuilder content: () -> Content) -> some View {
        HStack {
            Text(label).font(.system(size: 12))
            Spacer()
            Picker("", selection: selection, content: content)
                .labelsHidden()
                .controlSize(.small)
                .frame(width: 124)
        }
    }

    private static func formatTime(_ ms: Double) -> String {
        let d = Date(timeIntervalSince1970: ms / 1000.0)
        let f = DateFormatter()
        f.dateFormat = "MM-dd HH:mm"
        return f.string(from: d)
    }
}
