import SwiftUI

enum PagesTheme {
    // Editorial Studio palette: warm paper, obsidian ink, and restrained pine accent
    static let ink = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.95, green: 0.95, blue: 0.94, alpha: 1.0)
            : NSColor(srgbRed: 0.11, green: 0.10, blue: 0.09, alpha: 1.0)
    }))
    static let paperSurface = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.13, green: 0.13, blue: 0.13, alpha: 1.0)
            : NSColor(srgbRed: 0.988, green: 0.984, blue: 0.973, alpha: 1.0) // #FCFBF8 warm editorial paper
    }))
    static let paperLight = Color(red: 0.988, green: 0.984, blue: 0.973)

    // Restrained editorial pine accent (replaces noisy saturated orange everywhere)
    static let amber = Color(red: 0.12, green: 0.36, blue: 0.30) // #1E5B4C
    static func emphasizedFill(for contrast: ColorSchemeContrast) -> Color {
        contrast == .increased
            ? Color(red: 0.07, green: 0.24, blue: 0.20)
            : ink
    }

    static let amberText = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.48, green: 0.80, blue: 0.71, alpha: 1)
            : NSColor(srgbRed: 0.11, green: 0.34, blue: 0.28, alpha: 1)
    }))
    static let amberSoft = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.48, green: 0.80, blue: 0.71, alpha: 0.16)
            : NSColor(srgbRed: 0.12, green: 0.36, blue: 0.30, alpha: 0.09)
    }))
    static let subtleSelection = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(white: 1.0, alpha: 0.09)
            : NSColor(srgbRed: 0.11, green: 0.10, blue: 0.09, alpha: 0.065)
    }))
    static let wechatGreen = Color(red: 0.12, green: 0.36, blue: 0.30)
    static let sidebarSurface = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.11, green: 0.11, blue: 0.11, alpha: 1.0)
            : NSColor(srgbRed: 0.965, green: 0.961, blue: 0.949, alpha: 1.0) // #F6F5F2 warm stone
    }))
    static let canvasBackdrop = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.08, green: 0.08, blue: 0.08, alpha: 1.0)
            : NSColor(srgbRed: 0.941, green: 0.937, blue: 0.922, alpha: 1.0) // #F0EFEA gallery stone
    }))
    static let pillTrack = Color.primary.opacity(0.05)
    static let cardFill = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.16, green: 0.16, blue: 0.16, alpha: 1.0)
            : NSColor(srgbRed: 0.996, green: 0.994, blue: 0.988, alpha: 1.0)
    }))
    static let hairline = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(white: 1.0, alpha: 0.10)
            : NSColor(srgbRed: 0.11, green: 0.10, blue: 0.09, alpha: 0.085)
    }))
    static let controlBorder = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(white: 1.0, alpha: 0.16)
            : NSColor(srgbRed: 0.11, green: 0.10, blue: 0.09, alpha: 0.13)
    }))
    static let controlHoverFill = Color(nsColor: NSColor(name: nil, dynamicProvider: { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(white: 1.0, alpha: 0.09)
            : NSColor(srgbRed: 0.11, green: 0.10, blue: 0.09, alpha: 0.045)
    }))
}

enum EditorActionTone {
    case primary
    case secondary
    case accent
    case subtle
}

extension View {
    func editorActionStyle(prominent: Bool = false) -> some View {
        buttonStyle(EditorActionButtonStyle(tone: prominent ? .primary : .secondary))
    }

    func editorActionStyle(_ tone: EditorActionTone) -> some View {
        buttonStyle(EditorActionButtonStyle(tone: tone))
    }

    /// Unified precision keycap surface for Menu labels and custom gesture controls so they are pixel-identical to Buttons.
    func editorControlSurface(
        _ tone: EditorActionTone = .secondary,
        compact: Bool = true,
        iconOnly: Bool = false,
        fullWidth: Bool = false
    ) -> some View {
        modifier(EditorControlSurfaceModifier(tone: tone, compact: compact, iconOnly: iconOnly, fullWidth: fullWidth))
    }
}

private struct EditorControlSurfaceModifier: ViewModifier {
    let tone: EditorActionTone
    let compact: Bool
    let iconOnly: Bool
    let fullWidth: Bool
    var isPressed: Bool = false

    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.colorSchemeContrast) private var contrast
    @State private var hovering = false

    func body(content: Content) -> some View {
        let height: CGFloat = compact ? 26 : 30
        let radius: CGFloat = compact ? 7 : 8
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        let primaryFg = colorScheme == .dark ? Color.black.opacity(0.92) : Color.white

        let fg: Color = {
            switch tone {
            case .primary: return primaryFg
            case .secondary: return Color.primary.opacity(hovering ? 0.98 : 0.86)
            case .accent: return PagesTheme.amberText
            case .subtle: return Color.primary.opacity(hovering ? 0.92 : 0.65)
            }
        }()

        let bg: Color = {
            switch tone {
            case .primary: return PagesTheme.emphasizedFill(for: contrast)
            case .secondary: return PagesTheme.cardFill
            case .accent: return PagesTheme.amberSoft
            case .subtle: return hovering ? PagesTheme.controlHoverFill : Color.clear
            }
        }()

        let borderColor: Color = {
            if contrast == .increased && tone != .primary {
                return Color.primary.opacity(0.48)
            }
            switch tone {
            case .primary: return Color.primary.opacity(colorScheme == .dark ? 0.15 : 0.08)
            case .secondary: return hovering ? PagesTheme.controlBorder.opacity(1.35) : PagesTheme.controlBorder
            case .accent: return PagesTheme.amber.opacity(hovering ? 0.36 : 0.22)
            case .subtle: return hovering ? PagesTheme.hairline : Color.clear
            }
        }()

        let shadowOpacity: Double = {
            if colorScheme == .dark { return 0 }
            switch tone {
            case .primary: return isPressed ? 0.04 : 0.14
            case .secondary: return isPressed ? 0.01 : 0.055
            case .accent, .subtle: return 0
            }
        }()

        content
            .font(.system(size: compact ? 11.5 : 12.5, weight: tone == .primary ? .semibold : .medium))
            .labelStyle(.titleAndIcon)
            .foregroundStyle(fg)
            .padding(.horizontal, iconOnly ? 0 : (compact ? 9.5 : 13))
            .frame(
                minWidth: iconOnly ? height : nil,
                maxWidth: fullWidth ? .infinity : nil,
                minHeight: height,
                maxHeight: height
            )
            .background {
                shape.fill(bg)
                if isPressed {
                    shape.fill(Color.primary.opacity(tone == .primary ? 0.16 : 0.08))
                } else if hovering && tone != .subtle {
                    shape.fill(Color.primary.opacity(tone == .primary ? 0.08 : 0.03))
                }
            }
            .overlay {
                shape.strokeBorder(borderColor, lineWidth: 0.75)
            }
            .shadow(color: Color.black.opacity(shadowOpacity), radius: tone == .primary ? 2 : 1.2, y: tone == .primary ? 1 : 0.75)
            .contentShape(shape)
            .scaleEffect(isPressed ? 0.985 : 1.0)
            .animation(.easeOut(duration: 0.1), value: hovering)
            .animation(.easeOut(duration: 0.08), value: isPressed)
            .opacity(isEnabled ? 1 : 0.42)
            .onHover { hovering = isEnabled && $0 }
            .pagesCursor(.pointingHand)
    }
}

private struct EditorActionButtonStyle: ButtonStyle {
    let tone: EditorActionTone

    func makeBody(configuration: Configuration) -> some View {
        Appearance(configuration: configuration, tone: tone)
    }

    private struct Appearance: View {
        let configuration: Configuration
        let tone: EditorActionTone
        @Environment(\.controlSize) private var controlSize

        var body: some View {
            let compact = controlSize == .small || controlSize == .mini
            configuration.label
                .modifier(EditorControlSurfaceModifier(
                    tone: tone,
                    compact: compact,
                    iconOnly: false,
                    fullWidth: false,
                    isPressed: configuration.isPressed
                ))
        }
    }
}

/// Native macOS sidebar vibrancy surface (matches Apple Pages translucent sidebar material).
struct PagesSidebarMaterial: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = .sidebar
        view.blendingMode = .behindWindow
        view.state = .followsWindowActiveState
        return view
    }

    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {}
}

/// Compact editorial icon navigation bar for the left sidebar (replaces cramped 5-text pill bar).
struct PagesSidebarIconTabs: View {
    let items: [(tag: Int, title: String, icon: String)]
    @Binding var selection: Int

    var body: some View {
        HStack(spacing: 2) {
            ForEach(items, id: \.tag) { item in
                let active = selection == item.tag
                Button {
                    withAnimation(.easeInOut(duration: 0.15)) {
                        selection = item.tag
                    }
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: item.icon)
                            .font(.system(size: 12.5, weight: active ? .semibold : .regular))
                            .foregroundStyle(active ? Color.primary : Color.secondary.opacity(0.85))
                        Text(item.title)
                            .font(.system(size: 9.5, weight: active ? .semibold : .regular))
                            .foregroundStyle(active ? Color.primary : Color.secondary.opacity(0.85))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                    .background(
                        RoundedRectangle(cornerRadius: 8)
                            .fill(active ? PagesTheme.cardFill : Color.clear)
                            .shadow(color: active ? Color.black.opacity(0.05) : .clear, radius: 2, y: 1)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(active ? PagesTheme.hairline : Color.clear, lineWidth: 0.6)
                    )
                    .contentShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.pagesHit)
                .help(item.title)
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
    }
}

enum PagesPointerKind {
    case pointingHand
    case grabIdle
    case grabActive
    case arrow
}

extension View {
    /// Native SwiftUI pointer cursor (macOS 15+ .pointerStyle, with non-intrusive hover fallback on macOS 14).
    /// Never wraps controls in NSViewRepresentable, keeping SwiftUI button hit-testing and gestures 100% intact.
    @ViewBuilder
    func pagesCursor(_ kind: PagesPointerKind) -> some View {
        if #available(macOS 15.0, *) {
            switch kind {
            case .pointingHand:
                self.pointerStyle(.link)
            case .grabIdle:
                self.pointerStyle(.grabIdle)
            case .grabActive:
                self.pointerStyle(.grabActive)
            case .arrow:
                self.pointerStyle(.default)
            }
        } else {
            self.onHover { hovering in
                if hovering {
                    switch kind {
                    case .pointingHand: NSCursor.pointingHand.set()
                    case .grabIdle: NSCursor.openHand.set()
                    case .grabActive: NSCursor.closedHand.set()
                    case .arrow: NSCursor.arrow.set()
                    }
                } else {
                    NSCursor.arrow.set()
                }
            }
        }
    }
}

/// Full-area hit-testable plain button style for macOS SwiftUI (eliminates dead zones on transparent/padded areas, gives tactile press feedback, and enforces native pointing-hand cursor).
struct PagesHitButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.72 : 1.0)
            .pagesCursor(.pointingHand)
    }
}

extension ButtonStyle where Self == PagesHitButtonStyle {
    static var pagesHit: PagesHitButtonStyle { PagesHitButtonStyle() }
}

final class EditorHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

struct EditorColorWell: NSViewRepresentable {
    let label: String
    let color: NSColor
    let onOpen: () -> Void
    let onChange: (NSColor) -> Void
    @Environment(\.isEnabled) private var isEnabled

    func makeNSView(context: Context) -> Well {
        let well = Well(frame: .zero)
        well.colorWellStyle = .default
        well.supportsAlpha = false
        well.isContinuous = true
        well.target = well
        well.action = #selector(Well.sendColor)
        return well
    }

    func updateNSView(_ well: Well, context: Context) {
        well.setAccessibilityLabel(label)
        well.onOpen = onOpen
        well.onChange = onChange
        well.isEnabled = isEnabled
        if !well.isActive && well.color.wxHexString != color.wxHexString {
            well.color = color
        }
    }

    final class Well: NSColorWell {
        var onOpen: (() -> Void)?
        var onChange: ((NSColor) -> Void)?

        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

        override func activate(_ exclusive: Bool) {
            guard isEnabled else { return }
            if !isActive { onOpen?() }
            super.activate(exclusive)
        }

        @objc func sendColor() { onChange?(color) }
    }
}

/// Quiet editorial segmented switcher: elevated paper keycap on subtle track, zero visual noise.
struct PagesPillTabs: View {
    let items: [(tag: Int, title: String)]
    @Binding var selection: Int
    var useAmber: Bool = false
    var compact: Bool = false
    var icons: [Int: String] = [:]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let outerShape = RoundedRectangle(cornerRadius: compact ? 8 : 9, style: .continuous)
        let innerShape = RoundedRectangle(cornerRadius: compact ? 6 : 7, style: .continuous)
        HStack(spacing: 2) {
            ForEach(items, id: \.tag) { item in
                let active = selection == item.tag
                Button {
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.16)) {
                        selection = item.tag
                    }
                } label: {
                    HStack(spacing: 5) {
                        if let icon = icons[item.tag] {
                            Image(systemName: icon)
                        }
                        Text(item.title)
                    }
                    .lineLimit(1)
                    .font(.system(size: compact ? 11.5 : 12.5, weight: active ? .semibold : .medium))
                    .foregroundStyle(active ? Color.primary : Color.secondary)
                    .frame(maxWidth: .infinity, minHeight: icons.isEmpty ? (compact ? 24 : 26) : 30)
                    .padding(.horizontal, compact ? 5 : 8)
                    .background(
                        innerShape
                            .fill(active ? PagesTheme.cardFill : Color.primary.opacity(0.001))
                            .shadow(color: active ? Color.black.opacity(0.055) : .clear, radius: 1.8, y: 0.8)
                            .overlay {
                                if active {
                                    innerShape.strokeBorder(contrast == .increased ? Color.primary.opacity(0.55) : PagesTheme.controlBorder, lineWidth: 0.65)
                                }
                            }
                    )
                    .contentShape(innerShape)
                }
                .buttonStyle(.pagesHit)
                .accessibilityAddTraits(active ? .isSelected : [])
            }
        }
        .padding(3)
        .background(outerShape.fill(PagesTheme.pillTrack))
        .overlay(outerShape.strokeBorder(PagesTheme.hairline, lineWidth: 0.6))
        .contentShape(outerShape)
    }
}

/// Groups related title-bar commands on a whisper-quiet precision track.
struct PagesToolbarCapsule<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        HStack(spacing: 2) { content() }
            .padding(.horizontal, 3)
            .frame(height: 30)
            .background(shape.fill(PagesTheme.pillTrack))
            .overlay(shape.strokeBorder(PagesTheme.hairline, lineWidth: 0.6))
            .contentShape(shape)
    }
}

/// Transparent AppKit drag backdrop so users can drag the window from empty unified toolbar space.
struct ToolbarWindowDragArea: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ nsView: NSView, context: Context) {}

    private final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            window?.performDrag(with: event)
        }
    }
}

struct PagesToolbarIconButton: View {
    let icon: String
    var active: Bool = false
    var helpText: String = ""
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled
    @State private var hovering = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(active ? Color.primary : Color.primary.opacity(hovering ? 0.92 : 0.68))
                .frame(width: 28, height: 24)
                .background {
                    shape.fill(active ? PagesTheme.cardFill : .clear)
                    shape.fill(Color.primary.opacity(hovering && isEnabled && !active ? 0.05 : 0))
                }
                .overlay {
                    if active {
                        shape.strokeBorder(PagesTheme.controlBorder, lineWidth: 0.6)
                    }
                }
                .shadow(color: active ? Color.black.opacity(0.05) : .clear, radius: 1.5, y: 0.5)
                .contentShape(shape)
        }
        .buttonStyle(.pagesHit)
        .onHover { hovering = $0 }
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityLabel(helpText)
        .help(helpText)
    }
}

struct PagesSectionHeader: View {
    let title: String
    var trailing: String? = nil

    var body: some View {
        HStack {
            Text(title)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(.secondary)
            Spacer()
            if let trailing {
                Text(trailing)
                    .font(.system(size: 10.5))
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
        }
    }
}

/// Minimal editorial secondary tab bar with crisp ink underline.
struct PagesSubTabBar: View {
    let items: [(tag: Int, title: String)]
    @Binding var selection: Int

    var body: some View {
        HStack(spacing: 0) {
            ForEach(items, id: \.tag) { item in
                let active = selection == item.tag
                Button {
                    withAnimation(.easeInOut(duration: 0.15)) {
                        selection = item.tag
                    }
                } label: {
                    VStack(spacing: 5) {
                        Text(item.title)
                            .font(.system(size: 11.5, weight: active ? .semibold : .regular))
                            .foregroundStyle(active ? Color.primary : .secondary)
                            .frame(maxWidth: .infinity)
                        Rectangle()
                            .fill(active ? PagesTheme.ink : Color.clear)
                            .frame(height: 1.5)
                            .clipShape(Capsule())
                    }
                    .padding(.top, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.pagesHit)
                .accessibilityAddTraits(active ? .isSelected : [])
            }
        }
        .padding(.horizontal, 12)
        .overlay(alignment: .bottom) {
            Divider().opacity(0.5)
        }
    }
}

/// Apple Pages-style compact precision numeric stepper (value readout + decrement/increment buttons).
struct PagesStepperControl: View {
    let valueText: String
    var canDecrement: Bool = true
    var canIncrement: Bool = true
    let onDecrement: () -> Void
    let onIncrement: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Text(valueText)
                .font(.system(size: 12, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(.primary)
                .frame(minWidth: 48, alignment: .center)
                .padding(.horizontal, 6)

            Divider().frame(height: 14).opacity(0.55)

            Button(action: onDecrement) {
                Image(systemName: "minus")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(canDecrement ? Color.primary.opacity(0.8) : Color.secondary.opacity(0.35))
                    .frame(width: 24, height: 24)
            }
            .buttonStyle(.pagesHit)
            .accessibilityLabel("减少")
            .disabled(!canDecrement)

            Divider().frame(height: 14).opacity(0.55)

            Button(action: onIncrement) {
                Image(systemName: "plus")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(canIncrement ? Color.primary.opacity(0.8) : Color.secondary.opacity(0.35))
                    .frame(width: 24, height: 24)
            }
            .buttonStyle(.pagesHit)
            .accessibilityLabel("增加")
            .disabled(!canIncrement)
        }
        .frame(height: 26)
        .background(RoundedRectangle(cornerRadius: 6).fill(PagesTheme.cardFill))
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(PagesTheme.hairline, lineWidth: 0.75))
    }
}

struct DocumentParagraphStyle: Equatable {
    var name: String
    var size: Int?
    var after: Int?
    var color: String?
}

private struct ParagraphStyleDraft: Identifiable {
    let id: String
    let style: DocumentParagraphStyle
    let create: Bool
}

struct PagesParagraphStyleMenu: View {
    @ObservedObject var editor: EditorController
    @State private var draft: ParagraphStyleDraft?
    private var selection: WechatBlockKind { editor.blockKind }
    private var selected: DocumentParagraphStyle? { editor.documentStyles[editor.selectedStyleID] }

    var body: some View {
        Menu {
            ForEach(WechatBlockKind.allCases) { kind in
                Button {
                    editor.applyBlockKind(kind)
                } label: {
                    if kind == selection && selected == nil {
                        Label(kind.rawValue, systemImage: "checkmark")
                    } else {
                        Text(kind.rawValue)
                    }
                }
            }
            if !editor.documentStyles.isEmpty {
                Section("此文稿中的样式") {
                    ForEach(editor.documentStyles.keys.sorted { editor.documentStyles[$0]!.name < editor.documentStyles[$1]!.name }, id: \.self) { id in
                        if let style = editor.documentStyles[id] {
                            Button { editor.webBridge?.applyParagraphStyle(id) } label: {
                                if id == editor.selectedStyleID {
                                    Label(style.name, systemImage: "checkmark")
                                } else {
                                    Text(style.name)
                                }
                            }
                            .disabled(!editor.canStyleParagraph)
                        }
                    }
                }
            }
            Divider()
            Button("新建正文样式…") {
                draft = ParagraphStyleDraft(id: "s-" + UUID().uuidString.lowercased(), style: DocumentParagraphStyle(name: ""), create: true)
            }
            .disabled(!editor.canStyleParagraph)
            if let selected {
                Button("编辑“\(selected.name)”…") {
                    draft = ParagraphStyleDraft(id: editor.selectedStyleID, style: selected, create: false)
                }
            }
        } label: {
            HStack(spacing: 8) {
                if selection == .quote {
                    RoundedRectangle(cornerRadius: 1.5)
                        .fill(Color.secondary.opacity(0.55))
                        .frame(width: 3, height: 18)
                }
                Text(selected?.name ?? selection.rawValue)
                    .font(previewFont(for: selection))
                    .foregroundStyle(selection == .quote ? .secondary : .primary)
                    .lineLimit(1)
                Spacer()
                Image(systemName: "chevron.down")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 11)
            .frame(maxWidth: .infinity, minHeight: 36)
            .background(RoundedRectangle(cornerRadius: 8).fill(PagesTheme.cardFill))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(PagesTheme.hairline, lineWidth: 0.75))
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(.pagesHit)
        .accessibilityLabel("段落样式")
        .accessibilityValue(selected?.name ?? selection.rawValue)
        .pagesCursor(.pointingHand)
        .help("切换当前段落样式")
        .sheet(item: $draft) { item in
            DocumentStyleSheet(draft: item, editor: editor)
        }
    }

    private func previewFont(for kind: WechatBlockKind) -> Font {
        switch kind {
        case .h1: return .system(size: 17, weight: .bold)
        case .h2: return .system(size: 15.5, weight: .semibold)
        case .h3: return .system(size: 14, weight: .semibold)
        case .quote: return .system(size: 13.5, weight: .regular)
        default: return .system(size: 13.5, weight: .medium)
        }
    }
}

private struct DocumentStyleSheet: View {
    let draft: ParagraphStyleDraft
    @ObservedObject var editor: EditorController
    @Environment(\.dismiss) private var dismiss
    @State private var style: DocumentParagraphStyle

    init(draft: ParagraphStyleDraft, editor: EditorController) {
        self.draft = draft
        self.editor = editor
        _style = State(initialValue: draft.style)
    }

    private var name: String { style.name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var duplicate: Bool {
        WechatBlockKind.allCases.contains { $0.rawValue == name } ||
        editor.documentStyles.contains { $0.key != draft.id && $0.value.name == name }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(draft.create ? "新建正文样式" : "编辑正文样式").font(.headline)
            Form {
                TextField("样式名称", text: $style.name, prompt: Text("例如：编者按"))
                LabeledContent("字号") {
                    Toggle("自定义", isOn: Binding(get: { style.size != nil }, set: { style.size = $0 ? 16 : nil }))
                    if let size = style.size {
                        Stepper("\(size) px", value: Binding(get: { style.size ?? 16 }, set: { style.size = $0 }), in: 12...48)
                    }
                }
                LabeledContent("段后距") {
                    Toggle("自定义", isOn: Binding(get: { style.after != nil }, set: { style.after = $0 ? 16 : nil }))
                    if let after = style.after {
                        Stepper("\(after) px", value: Binding(get: { style.after ?? 16 }, set: { style.after = $0 }), in: 0...64)
                    }
                }
                LabeledContent("文字颜色") {
                    Toggle("自定义", isOn: Binding(get: { style.color != nil }, set: { style.color = $0 ? "#293d37" : nil }))
                    if let hex = style.color, let nsColor = NSColor(wxHex: hex) {
                        ColorPicker("样式颜色", selection: Binding(get: { Color(nsColor: nsColor) }, set: { style.color = NSColor($0).wxHexString }), supportsOpacity: false)
                            .labelsHidden()
                    }
                }
            }
            if duplicate {
                Text("这个样式名称已被使用。").font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                Spacer()
                Button("取消") { dismiss() }.editorActionStyle().keyboardShortcut(.cancelAction)
                Button(draft.create ? "创建并应用" : "更新全文样式") {
                    style.name = name
                    editor.webBridge?.updateDocumentStyle(id: draft.id, style: style, create: draft.create)
                    dismiss()
                }
                .editorActionStyle(prominent: true)
                .keyboardShortcut(.defaultAction)
                .disabled(name.isEmpty || name.count > 40 || duplicate || !editor.canStyleParagraph)
            }
        }
        .padding(20)
        .frame(width: 410)
    }
}

/// Miniature visual preview for each of the 8 WeChat themes (mirrors lib/article.mjs heading structure).
struct ThemeMiniPreview: View {
    let theme: WechatThemePreset

    var body: some View {
        let accent = Color(nsColor: theme.accentColor)
        let tint = Color(nsColor: theme.tintColor)
        let ink = Color(nsColor: theme.inkColor).opacity(0.42)

        VStack(alignment: .leading, spacing: 3) {
            ZStack(alignment: .leading) {
                switch theme {
                case .html, .kazike, .garden:
                    HStack(spacing: 3) {
                        RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 2.5, height: 10)
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 28, height: 4)
                    }
                case .editorial:
                    VStack(alignment: .leading, spacing: 2) {
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 28, height: 4)
                        Rectangle().fill(accent.opacity(0.45)).frame(height: 1)
                    }
                case .brief:
                    VStack(alignment: .leading, spacing: 0) {
                        Rectangle().fill(accent).frame(height: 2)
                        HStack {
                            RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 26, height: 3.5)
                            Spacer()
                        }
                        .padding(.horizontal, 3)
                        .padding(.vertical, 3)
                        .background(tint)
                    }
                case .tech:
                    HStack(spacing: 0) {
                        Rectangle().fill(accent).frame(width: 3, height: 11)
                        HStack {
                            RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 24, height: 3.5)
                            Spacer()
                        }
                        .padding(.leading, 3)
                        .frame(height: 11)
                        .background(tint)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 2))
                case .amber:
                    VStack(alignment: .leading, spacing: 2) {
                        RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 28, height: 4)
                        Rectangle().fill(accent).frame(height: 1.8)
                    }
                case .ink:
                    VStack(alignment: .leading, spacing: 2) {
                        Rectangle().fill(accent).frame(height: 1)
                        RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 26, height: 3.5)
                        Rectangle().fill(Color.secondary.opacity(0.4)).frame(height: 0.8)
                    }
                case .violet:
                    HStack(spacing: 0) {
                        Rectangle().fill(accent).frame(width: 2.5, height: 11)
                        HStack {
                            RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 24, height: 3.5)
                            Spacer()
                        }
                        .padding(.leading, 3)
                        .frame(height: 11)
                        .background(tint)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 2.5))
                case .coral:
                    VStack(alignment: .leading, spacing: 0) {
                        HStack {
                            RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 26, height: 3.5)
                            Spacer()
                        }
                        .padding(.horizontal, 3)
                        .padding(.vertical, 3)
                        .background(tint)
                        Rectangle().fill(accent).frame(height: 1.8)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 2))
                }
            }
            RoundedRectangle(cornerRadius: 1).fill(ink).frame(width: 36, height: 2.5)
            HStack(spacing: 2) {
                Rectangle().fill(accent.opacity(0.6)).frame(width: 1.5, height: 6)
                RoundedRectangle(cornerRadius: 1).fill(tint).frame(height: 6)
            }
        }
        .padding(5)
        .frame(width: 50, height: 38)
        .background(RoundedRectangle(cornerRadius: 5).fill(Color(nsColor: .textBackgroundColor)))
        .overlay(RoundedRectangle(cornerRadius: 5).stroke(Color.primary.opacity(0.1), lineWidth: 0.6))
    }
}

/// Miniature visual preview for all 51 WeChat catalog effects so users can see each layout before inserting.
struct EffectMiniPreview: View {
    let effect: CatalogEffect
    let accent: Color
    let tint: Color

    var body: some View {
        let id = effect.id
        let cat = effect.category ?? ""
        ZStack {
            RoundedRectangle(cornerRadius: 5)
                .fill(Color(nsColor: .textBackgroundColor))
                .overlay(RoundedRectangle(cornerRadius: 5).stroke(Color.primary.opacity(0.08), lineWidth: 0.6))

            Group {
                if id == "terminal" {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 2) {
                            Circle().fill(Color.red.opacity(0.85)).frame(width: 3, height: 3)
                            Circle().fill(Color.yellow.opacity(0.85)).frame(width: 3, height: 3)
                            Circle().fill(Color.green.opacity(0.85)).frame(width: 3, height: 3)
                            Spacer()
                        }
                        RoundedRectangle(cornerRadius: 1).fill(Color.white.opacity(0.85)).frame(width: 24, height: 2)
                        RoundedRectangle(cornerRadius: 1).fill(Color.green.opacity(0.85)).frame(width: 18, height: 2)
                    }
                    .padding(4)
                    .frame(width: 38, height: 24)
                    .background(RoundedRectangle(cornerRadius: 4).fill(Color(red: 0.11, green: 0.11, blue: 0.12)))
                } else if id == "benchmark" {
                    VStack(alignment: .leading, spacing: 3.5) {
                        Capsule().fill(accent).frame(width: 32, height: 4.5)
                        Capsule().fill(Color.secondary.opacity(0.45)).frame(width: 24, height: 3.5)
                        Capsule().fill(Color.secondary.opacity(0.28)).frame(width: 18, height: 3.5)
                    }
                    .frame(width: 36, alignment: .leading)
                } else if id == "curtain" {
                    HStack(spacing: 1) {
                        RoundedRectangle(cornerRadius: 2).fill(Color(red: 0.14, green: 0.13, blue: 0.12)).frame(width: 17, height: 22)
                        RoundedRectangle(cornerRadius: 2).fill(Color(red: 0.14, green: 0.13, blue: 0.12)).frame(width: 17, height: 22)
                    }
                    .overlay(Text("✦").font(.system(size: 8)).foregroundStyle(.white))
                } else if id == "beforeafter" {
                    HStack(spacing: 2) {
                        RoundedRectangle(cornerRadius: 2.5).fill(Color.secondary.opacity(0.22)).frame(width: 17, height: 22)
                        RoundedRectangle(cornerRadius: 2.5).fill(tint).frame(width: 17, height: 22)
                            .overlay(RoundedRectangle(cornerRadius: 2.5).stroke(accent, lineWidth: 0.9))
                    }
                } else if id == "pilltitle" {
                    HStack(spacing: 2.5) {
                        Rectangle().fill(accent.opacity(0.4)).frame(width: 6, height: 1)
                        RoundedRectangle(cornerRadius: 6)
                            .fill(accent)
                            .frame(width: 24, height: 11)
                            .overlay(RoundedRectangle(cornerRadius: 1).fill(.white.opacity(0.9)).frame(width: 12, height: 2.2))
                        Rectangle().fill(accent.opacity(0.4)).frame(width: 6, height: 1)
                    }
                } else if id == "bandtitle" {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(accent)
                        .frame(width: 38, height: 13)
                        .overlay(RoundedRectangle(cornerRadius: 1).fill(.white.opacity(0.9)).frame(width: 22, height: 2.5))
                } else if id == "gradienttitle" {
                    HStack(spacing: 0) {
                        Rectangle().fill(accent).frame(width: 2.5, height: 16)
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 20, height: 3)
                            .padding(.leading, 4)
                        Spacer(minLength: 0)
                    }
                    .frame(width: 38, height: 16)
                    .background(
                        LinearGradient(colors: [tint, tint.opacity(0.35), Color.clear], startPoint: .leading, endPoint: .trailing)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 2.5))
                } else if id == "stripetitle" {
                    VStack(spacing: 0) {
                        ZStack {
                            HStack(spacing: 3.5) {
                                ForEach(0..<7, id: \.self) { _ in
                                    Rectangle()
                                        .fill(accent.opacity(0.22))
                                        .frame(width: 1.5, height: 24)
                                        .rotationEffect(.degrees(35))
                                }
                            }
                            .frame(width: 38, height: 14)
                            .clipped()
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.9)).frame(width: 22, height: 3)
                        }
                        Rectangle().fill(accent).frame(width: 38, height: 1.8)
                    }
                    .frame(width: 38, height: 16)
                } else if id == "shadowtitle" {
                    ZStack {
                        RoundedRectangle(cornerRadius: 1.5)
                            .fill(accent.opacity(0.28))
                            .frame(width: 28, height: 4.5)
                            .offset(x: 2, y: 2.5)
                        RoundedRectangle(cornerRadius: 1.5)
                            .fill(accent)
                            .frame(width: 28, height: 4.5)
                    }
                } else if id == "motiontitle" {
                    VStack(spacing: 4) {
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.9)).frame(width: 26, height: 3.5)
                        ZStack(alignment: .leading) {
                            Rectangle().fill(accent.opacity(0.38)).frame(width: 36, height: 1.2)
                            Circle().fill(accent).frame(width: 4.5, height: 4.5).offset(x: 11)
                        }
                    }
                } else if id == "verticaltitle" {
                    VStack(spacing: 0) {
                        Rectangle().fill(accent).frame(height: 2.5)
                        VStack(alignment: .leading, spacing: 2.5) {
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 22, height: 3)
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.3)).frame(width: 16, height: 2)
                        }
                        .padding(.horizontal, 4)
                        .frame(width: 38, height: 17, alignment: .leading)
                        .background(tint)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 2.5))
                } else if id == "quiettitle" {
                    VStack(alignment: .leading, spacing: 3) {
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.45)).frame(width: 12, height: 1.8)
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.9)).frame(width: 28, height: 3.5)
                    }
                    .frame(width: 36, alignment: .leading)
                } else if id == "symboltitle" {
                    HStack(spacing: 3) {
                        Text("◇").font(.system(size: 7, weight: .semibold)).foregroundStyle(accent)
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.88)).frame(width: 18, height: 3)
                        Text("◇").font(.system(size: 7, weight: .semibold)).foregroundStyle(accent)
                    }
                } else if id == "frametitle" || id == "framecard" {
                    ZStack {
                        RoundedRectangle(cornerRadius: 2.5)
                            .stroke(accent.opacity(0.85), lineWidth: 1)
                            .frame(width: 38, height: 22)
                        RoundedRectangle(cornerRadius: 1.5)
                            .stroke(accent.opacity(0.55), lineWidth: 0.7)
                            .frame(width: 33, height: 17)
                        VStack(spacing: 2.5) {
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 20, height: 2.5)
                            if id == "framecard" {
                                RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.3)).frame(width: 24, height: 2)
                            }
                        }
                    }
                } else if id == "plaincard" || id == "axiscard" {
                    HStack(spacing: 4) {
                        Rectangle().fill(accent).frame(width: id == "axiscard" ? 2 : 1.2, height: 20)
                        VStack(alignment: .leading, spacing: 3) {
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 22, height: 2.8)
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.32)).frame(width: 28, height: 2)
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.22)).frame(width: 20, height: 2)
                        }
                    }
                    .frame(width: 36, alignment: .leading)
                } else if id == "tintcard" || id == "fold" {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(tint)
                        .frame(width: 38, height: 22)
                        .overlay(
                            VStack(alignment: .leading, spacing: 2.5) {
                                RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 18, height: 2.5)
                                RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.3)).frame(width: 26, height: 2)
                            }
                            .padding(.horizontal, 5),
                            alignment: .leading
                        )
                } else if id == "rulecard" {
                    ZStack(alignment: .leading) {
                        VStack(spacing: 4.5) {
                            ForEach(0..<4, id: \.self) { _ in
                                Rectangle().fill(accent.opacity(0.25)).frame(width: 36, height: 0.8)
                            }
                        }
                        VStack(alignment: .leading, spacing: 3.5) {
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 20, height: 2.5)
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.35)).frame(width: 28, height: 2)
                        }
                        .padding(.leading, 3)
                    }
                    .frame(width: 38, height: 22)
                } else if id == "lettercard" {
                    VStack(spacing: 0) {
                        Rectangle().fill(accent.opacity(0.85)).frame(height: 1)
                        Rectangle().fill(Color.clear).frame(height: 1.5)
                        Rectangle().fill(accent.opacity(0.55)).frame(height: 0.8)
                        VStack(alignment: .leading, spacing: 2) {
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.8)).frame(width: 18, height: 2.2)
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.32)).frame(width: 26, height: 1.8)
                        }
                        .padding(.vertical, 3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 4)
                        .background(Color(red: 1.0, green: 0.98, blue: 0.94))
                        Rectangle().fill(accent.opacity(0.55)).frame(height: 0.8)
                        Rectangle().fill(Color.clear).frame(height: 1.5)
                        Rectangle().fill(accent.opacity(0.85)).frame(height: 1)
                    }
                    .frame(width: 38)
                } else if id == "bubblecard" {
                    VStack(spacing: 3) {
                        HStack {
                            RoundedRectangle(cornerRadius: 4).fill(tint).frame(width: 24, height: 8)
                                .overlay(RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.8)).frame(width: 14, height: 2))
                            Spacer(minLength: 0)
                        }
                        HStack {
                            Spacer(minLength: 0)
                            RoundedRectangle(cornerRadius: 4).fill(Color.secondary.opacity(0.18)).frame(width: 26, height: 8)
                                .overlay(RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.35)).frame(width: 16, height: 2))
                        }
                    }
                    .frame(width: 38)
                } else if id == "scrollcard" {
                    RoundedRectangle(cornerRadius: 4)
                        .stroke(accent.opacity(0.8), lineWidth: 1)
                        .frame(width: 38, height: 22)
                        .overlay(
                            VStack(alignment: .leading, spacing: 2.5) {
                                RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 20, height: 2.5)
                                RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.3)).frame(width: 26, height: 2)
                            }
                            .padding(.horizontal, 5),
                            alignment: .leading
                        )
                } else if id == "numtitle" {
                    VStack(spacing: 3) {
                        HStack(spacing: 3) {
                            RoundedRectangle(cornerRadius: 2).fill(accent).frame(width: 10, height: 8)
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.8)).frame(width: 20, height: 3.5)
                        }
                        Rectangle().fill(accent).frame(width: 34, height: 1)
                    }
                } else if id == "linetitle" || id == "split" {
                    VStack(spacing: 3) {
                        Rectangle().fill(accent).frame(width: 34, height: 1.5)
                        RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 22, height: 3)
                        Rectangle().fill(accent.opacity(0.5)).frame(width: 34, height: 1)
                    }
                } else if id == "card" {
                    VStack(spacing: 0) {
                        Rectangle().fill(accent).frame(height: 8)
                        VStack(alignment: .leading, spacing: 2) {
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.35)).frame(width: 24, height: 2)
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.25)).frame(width: 18, height: 2)
                        }
                        .padding(3)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    }
                    .frame(width: 38, height: 24)
                    .clipShape(RoundedRectangle(cornerRadius: 3))
                    .overlay(RoundedRectangle(cornerRadius: 3).stroke(accent.opacity(0.7), lineWidth: 0.7))
                } else if id == "compare" {
                    HStack(spacing: 3) {
                        VStack(spacing: 0) {
                            Rectangle().fill(Color.secondary.opacity(0.5)).frame(height: 2)
                            Rectangle().fill(Color.secondary.opacity(0.12))
                        }
                        VStack(spacing: 0) {
                            Rectangle().fill(accent).frame(height: 2)
                            Rectangle().fill(tint)
                        }
                    }
                    .frame(width: 38, height: 22)
                } else if id == "percentbars" {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach([28, 18, 23], id: \.self) { width in
                            Capsule().fill(tint).frame(width: 34, height: 4)
                                .overlay(alignment: .leading) { Capsule().fill(accent).frame(width: CGFloat(width)) }
                        }
                    }
                } else if id == "metrics" {
                    HStack(spacing: 2.5) {
                        ForEach(0..<3, id: \.self) { _ in
                            VStack(spacing: 2) {
                                RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 7, height: 4)
                                RoundedRectangle(cornerRadius: 1).fill(Color.secondary.opacity(0.4)).frame(width: 8, height: 2)
                            }
                            .frame(width: 11, height: 20)
                            .background(RoundedRectangle(cornerRadius: 2).fill(tint))
                        }
                    }
                } else if id == "timeline" || id == "steps" {
                    HStack(spacing: 4) {
                        Rectangle().fill(accent).frame(width: 1.5, height: 20)
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(0..<3, id: \.self) { _ in
                                HStack(spacing: 2) {
                                    Circle().fill(accent).frame(width: 3.5, height: 3.5)
                                    RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.35)).frame(width: 22, height: 2.5)
                                }
                            }
                        }
                    }
                } else if cat == "image" || id == "gallery" || id == "photoplay" || id == "phototap" {
                    HStack(spacing: 2.5) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(tint)
                            .frame(width: 22, height: 20)
                            .overlay(Image(systemName: "photo").font(.system(size: 9)).foregroundStyle(accent))
                        RoundedRectangle(cornerRadius: 2)
                            .fill(tint.opacity(0.75))
                            .frame(width: 12, height: 20)
                    }
                } else if id == "qa" {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 3) {
                            Text("Q").font(.system(size: 7, weight: .bold)).foregroundStyle(.white).frame(width: 9, height: 9).background(RoundedRectangle(cornerRadius: 2).fill(accent))
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.45)).frame(width: 22, height: 2.5)
                        }
                        HStack(spacing: 3) {
                            Text("A").font(.system(size: 7, weight: .bold)).foregroundStyle(accent).frame(width: 9, height: 9).background(RoundedRectangle(cornerRadius: 2).fill(tint))
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.3)).frame(width: 20, height: 2.5)
                        }
                    }
                } else if id == "ticketcard" || id == "shadowcard" || id == "follow" {
                    RoundedRectangle(cornerRadius: 4)
                        .fill(tint)
                        .frame(width: 38, height: 22)
                        .overlay(
                            RoundedRectangle(cornerRadius: 4)
                                .stroke(accent.opacity(0.7), style: StrokeStyle(lineWidth: 0.9, dash: [2.5, 2]))
                        )
                        .overlay(
                            VStack(spacing: 2.5) {
                                RoundedRectangle(cornerRadius: 1).fill(accent).frame(width: 22, height: 2.5)
                                RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.3)).frame(width: 28, height: 2)
                            }
                        )
                } else {
                    HStack(spacing: 0) {
                        Rectangle().fill(accent).frame(width: 3, height: 22)
                        VStack(alignment: .leading, spacing: 3) {
                            RoundedRectangle(cornerRadius: 1).fill(accent.opacity(0.85)).frame(width: 22, height: 3)
                            RoundedRectangle(cornerRadius: 1).fill(Color.primary.opacity(0.3)).frame(width: 28, height: 2.2)
                        }
                        .padding(.leading, 4)
                        .frame(width: 34, height: 22, alignment: .leading)
                        .background(tint)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 3))
                }
            }
        }
        .frame(width: 48, height: 34)
    }
}

/// Classic 2x3 six-dot drag handle icon for block reordering.
struct PagesDragGripDots: View {
    var active: Bool = false

    var body: some View {
        VStack(spacing: 2.5) {
            ForEach(0..<3, id: \.self) { _ in
                HStack(spacing: 2.5) {
                    Circle().frame(width: 2.5, height: 2.5)
                    Circle().frame(width: 2.5, height: 2.5)
                }
            }
        }
        .foregroundStyle(active ? PagesTheme.amberText : Color.secondary.opacity(0.68))
    }
}
