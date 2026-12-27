import UIKit
import SwiftUI
import UIKit
import VamoKit

extension Color {
    init(ep color: EPColor) {
        self.init(.sRGB, red: Double(color.red) / 255, green: Double(color.green) / 255, blue: Double(color.blue) / 255, opacity: color.alpha)
    }
}

enum EP {
    static let green = Color(hex: EmeraldPearl.green)
    static let sage = Color(hex: EmeraldPearl.sage)
    static let mint = Color(hex: EmeraldPearl.mint)
    static let headerMint = Color(hex: EmeraldPearl.headerMint)
    static let tintMint = Color(hex: EmeraldPearl.tintMint)
    static let white = Color(hex: EmeraldPearl.white)
    static let pearl = Color(hex: EmeraldPearl.pearl)
    static let ink = Color(hex: EmeraldPearl.ink)
    static let red = Color(hex: EmeraldPearl.red)
    static let iconPlain = Color(hex: EmeraldPearl.iconPlain)
    static let courtSelected = Color(hex: EmeraldPearl.courtSelected)
    static let radarWeb = Color(hex: EmeraldPearl.radarWeb)
    static let bookGreen = Color(hex: EmeraldPearl.bookGreen)
    static let readable = Color(hex: EmeraldPearl.readable)
    static let hairline = Color(hex: EmeraldPearl.hairline)
    static let radarFill = Color(hex: 0xE2EBE7)
    static let line = Color(ep: EmeraldPearl.line)
    static let syslineBorder = Color(ep: EmeraldPearl.syslineBorder)
    static let syslineCard = Color(ep: EmeraldPearl.syslineCard)
    static let syslinePressed = Color(ep: EmeraldPearl.syslinePressed)
    static let hero = headerMint

    static var sheetShape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(topLeadingRadius: EmeraldPearl.Geometry.sheetTopRadius, bottomLeadingRadius: 0, bottomTrailingRadius: 0,
                               topTrailingRadius: EmeraldPearl.Geometry.sheetTopRadius, style: .continuous)
    }

    static func text(_ role: EPTextRole, on surface: EPSurface) -> Color { Color(ep: EmeraldPearl.text(role, on: surface)) }
}

private struct EPSurfaceKey: EnvironmentKey {
    static let defaultValue: EPSurface = .white
}

private struct EPActiveKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var epSurface: EPSurface {
        get { self[EPSurfaceKey.self] }
        set { self[EPSurfaceKey.self] = newValue }
    }

    var epActive: Bool {
        get { self[EPActiveKey.self] }
        set { self[EPActiveKey.self] = newValue }
    }
}

extension UIColor {
    convenience init(ep color: EPColor) {
        self.init(red: CGFloat(color.red) / 255, green: CGFloat(color.green) / 255, blue: CGFloat(color.blue) / 255, alpha: CGFloat(color.alpha))
    }
}

extension UITextField {
    func applyEmeraldPearl(surface: EPSurface, placeholder: String?) {
        textColor = UIColor(ep: EmeraldPearl.text(.primary, on: surface))
        tintColor = UIColor(ep: EmeraldPearl.text(.accent, on: surface))
        if let placeholder { attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(ep: EmeraldPearl.placeholder(on: surface))]) }
    }
}

struct EPNavigationBar: ViewModifier {
    func body(content: Content) -> some View {
        content
            .toolbarBackground(EP.hero, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarColorScheme(.light, for: .navigationBar)
    }
}

struct EPSheet<Content: View>: View {
    var fill: Color = EP.white
    @ViewBuilder let content: Content

    var body: some View {
        content
            .environment(\.epSurface, .white)
            .environment(\.epActive, true)
            .environment(\.colorScheme, .light)
            .foregroundStyle(EP.text(.primary, on: .white))
            .tint(EP.green)
            .scrollContentBackground(.hidden)
            .listStyle(.plain)
            .listRowSeparatorTint(EP.line)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipShape(EP.sheetShape)
            .background { EP.sheetShape.fill(fill).ignoresSafeArea(.container, edges: .bottom) }
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
    }
}

struct EPScreen<Controls: View, Trailing: View, Content: View>: View {
    private let title: String?
    private let trailing: Trailing
    private let hasTrailing: Bool
    private let controls: Controls
    private let hasControls: Bool
    private let controlsMaxHeight: CGFloat?
    private let content: Content

    init(title: String? = nil, controlsMaxHeight: CGFloat? = nil, @ViewBuilder trailing: () -> Trailing, @ViewBuilder controls: () -> Controls, @ViewBuilder content: () -> Content) {
        self.title = title
        self.trailing = trailing()
        self.hasTrailing = true
        self.controls = controls()
        self.hasControls = true
        self.controlsMaxHeight = controlsMaxHeight
        self.content = content()
    }

    @ViewBuilder private var controlsRegion: some View {
        let stack = VStack(alignment: .leading, spacing: EmeraldPearl.Geometry.controlsGap) { controls }
        if let controlsMaxHeight {
            ViewThatFits(in: .vertical) {
                stack
                ScrollView { stack }.scrollBounceBehavior(.basedOnSize)
            }
            .frame(maxHeight: controlsMaxHeight)
        } else {
            stack
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            if hasControls {
                controlsRegion
                    .zIndex(1)
                    .padding(.horizontal, EmeraldPearl.Geometry.headerPadding)
                    .padding(.bottom, EmeraldPearl.Geometry.controlsBottom)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .environment(\.epSurface, .green)
                    .environment(\.epActive, true)
                    .environment(\.colorScheme, .light)
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .tint(EP.ink)
                    .background(EP.hero)
                    .overlay(alignment: .bottom) { Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline).accessibilityHidden(true) }
            }
            EPSheet { content }
        }
        .tint(EP.ink)
        .background(EP.hero.ignoresSafeArea())
        .modifier(EPNavigationBar())
        .modifier(EPTitle(title: title))
        .toolbar {
            if hasTrailing {
                ToolbarItem(placement: .topBarTrailing) { trailing }
            }
        }
    }
}

private struct EPTitle: ViewModifier {
    let title: String?

    func body(content: Content) -> some View {
        if let title {
            content.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        } else {
            content
        }
    }
}

extension EPScreen where Trailing == EmptyView {
    init(title: String? = nil, controlsMaxHeight: CGFloat? = nil, @ViewBuilder controls: () -> Controls, @ViewBuilder content: () -> Content) {
        self.title = title
        self.trailing = EmptyView()
        self.hasTrailing = false
        self.controls = controls()
        self.hasControls = true
        self.controlsMaxHeight = controlsMaxHeight
        self.content = content()
    }
}

extension EPScreen where Controls == EmptyView, Trailing == EmptyView {
    init(title: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.trailing = EmptyView()
        self.hasTrailing = false
        self.controls = EmptyView()
        self.hasControls = false
        self.controlsMaxHeight = nil
        self.content = content()
    }
}

extension EPScreen where Controls == EmptyView {
    init(title: String? = nil, @ViewBuilder trailing: () -> Trailing, @ViewBuilder content: () -> Content) {
        self.title = title
        self.trailing = trailing()
        self.hasTrailing = true
        self.controls = EmptyView()
        self.hasControls = false
        self.controlsMaxHeight = nil
        self.content = content()
    }
}

struct EPHeader: View {
    let title: String
    var subtitle: String? = nil
    var size: EPHeaderSize = .page

    var body: some View {
        let points = size == .auth ? EmeraldPearl.Geometry.authTitleSize : EmeraldPearl.Geometry.pageTitleSize
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.system(size: points, weight: .bold))
                .tracking(size == .auth ? -0.055 * points : -0.035 * points)
                .foregroundStyle(EP.text(.primary, on: .green))
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle).font(.subheadline).foregroundStyle(EP.text(.secondary, on: .green))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 2)
    }
}

struct EPGreenRegion<Content: View>: View {
    @ViewBuilder let content: Content
    var bottomPadding: CGFloat? = nil

    var body: some View {
        content
            .environment(\.epSurface, .green)
            .environment(\.epActive, true)
            .environment(\.colorScheme, .light)
            .foregroundStyle(EP.text(.primary, on: .green))
            .tint(EP.ink)
            .padding(.horizontal, EmeraldPearl.Geometry.headerPadding)
            .padding(.bottom, bottomPadding ?? EmeraldPearl.Geometry.controlsBottom)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct EPPageHeader: View {
    let title: String
    let back: () -> Void
    var avatar: AnyView? = nil
    var subtitle: String? = nil
    var headerHeight: CGFloat? = nil
    var bandHeight: CGFloat? = nil
    var backSize: CGFloat? = nil
    var backLeading: CGFloat? = nil
    var titleSize: CGFloat? = nil
    var titleWeight: Font.Weight? = nil
    var gap: CGFloat? = nil
    var titleTap: (() -> Void)? = nil
    var showsBack = true

    var body: some View {
        HStack(spacing: gap ?? (avatar == nil ? 11 : 9)) {
            if showsBack {
            Button(action: back) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .frame(width: backSize ?? 42, height: backSize ?? 42)
                    .background(Circle().fill(Color.white))
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .contentShape(Circle())
            .accessibilityLabel("Back")
            .accessibilityIdentifier("epPageBack")
            }
            if let avatar {
                avatar
                    .frame(width: 26, height: 26)
                    .clipShape(Circle())
                    .accessibilityHidden(true)
            }
            if let titleTap {
                Button(action: titleTap) { titleBlock }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("epPageTitleTap")
            } else {
                titleBlock
            }
        }
        .padding(.leading, backLeading ?? 11)
        .padding(.trailing, 16)
        .frame(maxWidth: .infinity, minHeight: bandHeight ?? headerHeight ?? 62, alignment: .leading)
        .background(EP.hero)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(EP.hairline)
                .frame(height: 1)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: titleSize ?? 22, weight: titleWeight ?? .bold))
                .foregroundStyle(EP.text(.primary, on: .green))
                .lineLimit(1)
                .accessibilityIdentifier("epPageTitle")
            if let subtitle {
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(EP.text(.secondary, on: .green))
                    .lineLimit(1)
                    .accessibilityIdentifier("epPageSubtitle")
            }
        }
    }
}

struct EPTabRootHeader<Trailing: View, Controls: View>: View {
    let title: String
    var titleSize: CGFloat = 24
    var topPadding: CGFloat = 13
    var bottomPadding: CGFloat = EmeraldPearl.Geometry.controlsBottom
    var controlsTopPadding: CGFloat = 0
    var controlsMaxHeight: CGFloat? = nil
    @ViewBuilder var trailing: () -> Trailing
    @ViewBuilder var controls: () -> Controls

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Text(title)
                    .font(.system(size: titleSize, weight: .bold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("epTabTitle")
                Spacer(minLength: 12)
                trailing()
            }
            .padding(.leading, 19)
            .padding(.trailing, 16)
            .padding(.top, topPadding)
            controlsBlock
                .padding(.top, controlsTopPadding)
        }
        .background(EP.hero)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(EP.hairline)
                .frame(height: 1)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private var controlsBlock: some View {
        let stack = VStack(alignment: .leading, spacing: EmeraldPearl.Geometry.controlsGap) { controls() }
        Group {
            if let controlsMaxHeight {
                ViewThatFits(in: .vertical) {
                    stack
                    ScrollView { stack }.scrollBounceBehavior(.basedOnSize)
                }
                .frame(maxHeight: controlsMaxHeight)
            } else {
                stack
            }
        }
        .padding(.horizontal, EmeraldPearl.Geometry.headerPadding)
        .padding(.bottom, bottomPadding)
        .environment(\.epSurface, .green)
        .environment(\.epActive, true)
        .environment(\.colorScheme, .light)
        .foregroundStyle(EP.text(.primary, on: .green))
        .tint(EP.ink)
    }
}

struct EPTabRootScreen<Trailing: View, Controls: View, Content: View>: View {
    let title: String
    var titleSize: CGFloat = 24
    var topPadding: CGFloat = 13
    var bottomPadding: CGFloat = EmeraldPearl.Geometry.controlsBottom
    var controlsTopPadding: CGFloat = 0
    var controlsMaxHeight: CGFloat? = nil
    @ViewBuilder var trailing: () -> Trailing
    @ViewBuilder var controls: () -> Controls
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            EPTabRootHeader(title: title, titleSize: titleSize, topPadding: topPadding, bottomPadding: bottomPadding, controlsTopPadding: controlsTopPadding, controlsMaxHeight: controlsMaxHeight, trailing: trailing, controls: controls)
            EPSheet { content() }
        }
        .tint(EP.ink)
        .background(EP.hero.ignoresSafeArea())
        .modifier(EPNavigationBar())
        .modifier(EPTitle(title: nil))
        .toolbar(.hidden, for: .navigationBar)
    }
}

struct EPPageScreen<Header: View, Content: View>: View {
    let title: String?
    var band: Color? = nil
    @ViewBuilder let header: () -> Header
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            header()
            EPSheet(fill: band ?? EP.white) { content() }
        }
        .tint(EP.ink)
        .background((band ?? EP.hero).ignoresSafeArea())
        .modifier(EPNavigationBar())
        .modifier(EPTitle(title: title))
        .toolbar(.hidden, for: .navigationBar)
        .modifier(EPSwipeBack())
    }
}

struct EPSwipeBack: ViewModifier {
    func body(content: Content) -> some View {
        content.background(EPSwipeBackHost().allowsHitTesting(false))
    }
}

extension View {
    func epSwipeBack() -> some View { modifier(EPSwipeBack()) }
}

private final class EPSwipeBackGate: NSObject, UIGestureRecognizerDelegate {
    weak var controller: UINavigationController?

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        (controller?.viewControllers.count ?? 0) > 1
    }
}

private struct EPSwipeBackHost: UIViewRepresentable {
    final class State {
        weak var controller: UINavigationController?
        var originalDelegate: (any UIGestureRecognizerDelegate)?
        var gate: EPSwipeBackGate?
        var installed = false
    }

    func makeCoordinator() -> State { State() }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        DispatchQueue.main.async { MainActor.assumeIsolated { Self.attach(view, state: context.coordinator) } }
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {}

    static func dismantleUIView(_ view: UIView, coordinator: State) {
        MainActor.assumeIsolated {
            if let controller = coordinator.controller, let gate = coordinator.gate, let recognizer = controller.interactivePopGestureRecognizer, recognizer.delegate === gate {
                recognizer.delegate = coordinator.originalDelegate
            }
            coordinator.controller = nil
            coordinator.originalDelegate = nil
            coordinator.gate = nil
            coordinator.installed = false
        }
    }

    @MainActor private static func attach(_ view: UIView, state: State) {
        var responder = view.next
        while let current = responder {
            if let controller = current as? UINavigationController {
                state.controller = controller
                let gate = EPSwipeBackGate()
                gate.controller = controller
                state.gate = gate
                if let recognizer = controller.interactivePopGestureRecognizer, !state.installed {
                    state.originalDelegate = recognizer.delegate
                    recognizer.delegate = gate
                    recognizer.isEnabled = true
                    state.installed = true
                }
                return
            }
            responder = current.next
        }
    }
}

struct EPHero<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        content
            .environment(\.epSurface, .green)
            .environment(\.epActive, true)
            .environment(\.colorScheme, .light)
            .foregroundStyle(EP.text(.primary, on: .green))
            .tint(EP.ink)
            .padding(.horizontal, EmeraldPearl.Geometry.headerPadding)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: EmeraldPearl.Geometry.headerMinHeight, alignment: .leading)
            .background(EP.hero.ignoresSafeArea(edges: .top))
    }
}

private struct EPButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let role: EPButtonRole
    let surface: EPSurface?
    let fillsWidth: Bool
    var minHeight: CGFloat = EmeraldPearl.Geometry.buttonHeight
    var hPadding: CGFloat? = nil
    @Environment(\.epSurface) private var inherited
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        let resolved = surface ?? inherited
        let base = EmeraldPearl.button(role, on: resolved, enabled: enabled)
        let spec = configuration.isPressed && enabled ? EmeraldPearl.pressed(base, on: resolved) : base
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous)
        configuration.label
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(Color(ep: spec.foreground))
            .frame(maxWidth: fillsWidth ? .infinity : nil, minHeight: minHeight)
            .padding(.horizontal, hPadding ?? 16)
            .background(shape.fill(spec.fill.map { Color(ep: $0) } ?? Color.clear))
            .overlay(shape.strokeBorder(spec.border.map { Color(ep: $0) } ?? Color.clear, lineWidth: EmeraldPearl.Geometry.buttonBorder))
            .contentShape(shape)
    }
}

struct EPButtonStyle: ButtonStyle {
    var role: EPButtonRole = .primary
    var surface: EPSurface? = nil
    var fillsWidth = true
    var minHeight: CGFloat = EmeraldPearl.Geometry.buttonHeight
    var hPadding: CGFloat? = nil

    func makeBody(configuration: Configuration) -> some View {
        EPButtonBody(configuration: configuration, role: role, surface: surface, fillsWidth: fillsWidth, minHeight: minHeight, hPadding: hPadding)
    }
}

struct EPProminent: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        EPButtonBody(configuration: configuration, role: configuration.role == .destructive ? .destructive : .primary,
                     surface: nil, fillsWidth: false, minHeight: EmeraldPearl.Geometry.buttonHeight, hPadding: 16)
    }
}

struct EPChipLook: ViewModifier {
    let selected: Bool
    var pressed = false
    var surface: EPSurface? = nil
    @Environment(\.epSurface) private var inherited

    func body(content: Content) -> some View {
        let resolved = surface ?? inherited
        let base = EmeraldPearl.chip(selected: selected, on: resolved)
        let spec = pressed ? EmeraldPearl.pressed(base, on: resolved) : base
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous)
        content
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color(ep: spec.foreground))
            .padding(.horizontal, 12)
            .frame(minHeight: EmeraldPearl.chipHeight(on: resolved))
            .background(shape.fill(spec.fill.map { Color(ep: $0) } ?? Color.clear))
            .frame(minHeight: EmeraldPearl.Geometry.sheetChipHeight)
            .contentShape(Rectangle())
    }
}

private struct EPChipBody: View {
    let configuration: ButtonStyleConfiguration
    let selected: Bool
    let surface: EPSurface?

    var body: some View {
        configuration.label.modifier(EPChipLook(selected: selected, pressed: configuration.isPressed, surface: surface))
    }
}

struct EPChipStyle: ButtonStyle {
    let selected: Bool
    var surface: EPSurface? = nil

    func makeBody(configuration: Configuration) -> some View {
        EPChipBody(configuration: configuration, selected: selected, surface: surface)
    }
}

struct EPChip: View {
    let title: String
    let selected: Bool
    var wraps = false
    private let action: () -> Void

    init(title: String, selected: Bool, wraps: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.selected = selected
        self.wraps = wraps
        self.action = action
    }

    var body: some View {
        Button { action() } label: {
            Text(title)
                .lineLimit(wraps ? nil : 1)
                .fixedSize(horizontal: false, vertical: wraps)
                .multilineTextAlignment(.center)
        }
        .buttonStyle(EPChipStyle(selected: selected))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct EPSegmentBody: View {
    let configuration: ButtonStyleConfiguration
    let selected: Bool
    var buttonHeight: CGFloat? = nil
    @Environment(\.epSurface) private var surface

    var body: some View {
        let base = EmeraldPearl.segment(selected: selected)
        let spec = configuration.isPressed ? EmeraldPearl.pressed(base, on: surface) : base
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.segmentButtonRadius, style: .continuous)
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color(ep: spec.foreground))
            .frame(maxWidth: .infinity, minHeight: buttonHeight ?? EmeraldPearl.Geometry.segmentButtonHeight)
            .background(shape.fill(spec.fill.map { Color(ep: $0) } ?? Color.clear))
            .contentShape(shape)
    }
}

struct EPSegmented<Value: Hashable>: View {
    @Binding var selection: Value
    let options: [(value: Value, label: String)]
    var label: String? = nil
    var identifier: String? = nil
    var buttonHeight: CGFloat? = nil
    var optionIdentifier: ((Value) -> String)? = nil
    @Environment(\.epSurface) private var surface

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options.indices, id: \.self) { index in
                let option = options[index]
                Button { selection = option.value } label: { Text(option.label).lineLimit(1) }
                    .buttonStyle(EPSegmentStyle(selected: selection == option.value, buttonHeight: buttonHeight))
                    .accessibilityLabel(option.label)
                    .accessibilityAddTraits(selection == option.value ? .isSelected : [])
                    .accessibilityIdentifier(optionIdentifier?(option.value) ?? "")
                    .padding(.vertical, EmeraldPearl.Geometry.segmentInset)
                    .padding(.leading, index == options.startIndex ? EmeraldPearl.Geometry.segmentInset : 0)
                    .padding(.trailing, index == options.endIndex - 1 ? EmeraldPearl.Geometry.segmentInset : 0)
            }
        }
        .background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.segmentRadius, style: .continuous).fill(EP.white))
        .overlay {
            RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.segmentRadius, style: .continuous)
                .strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier ?? "")
    }
}

struct EPSegmentStyle: ButtonStyle {
    let selected: Bool
    var buttonHeight: CGFloat? = nil

    func makeBody(configuration: Configuration) -> some View {
        EPSegmentBody(configuration: configuration, selected: selected, buttonHeight: buttonHeight)
    }
}

private struct EPTextBody: ViewModifier {
    let role: EPTextRole
    let surface: EPSurface?
    @Environment(\.epSurface) private var inherited

    func body(content: Content) -> some View {
        content.foregroundStyle(EP.text(role, on: surface ?? inherited))
    }
}

struct EPFieldBox<Content: View>: View {
    var surface: EPSurface? = nil
    var size: EPFieldSize = .standard
    var focused = false
    @ViewBuilder let content: Content
    @Environment(\.epSurface) private var inherited

    var body: some View {
        let resolved = surface ?? inherited
        let metrics = EmeraldPearl.fieldMetrics(size, on: resolved)
        let shape = RoundedRectangle(cornerRadius: metrics.radius, style: .continuous)
        let ring = focused ? Color(ep: EmeraldPearl.text(.accent, on: resolved)) : Color(ep: EmeraldPearl.fieldBoundary(on: resolved))
        content
            .padding(.horizontal, 12)
            .frame(minHeight: metrics.height)
            .background(shape.fill(EP.white))
            .overlay(shape.strokeBorder(ring, lineWidth: focused ? EmeraldPearl.Geometry.focusRing : 1))
    }
}

struct EPFieldPrefix: View {
    let text: String
    @Environment(\.epSurface) private var surface

    var body: some View {
        HStack(spacing: 10) {
            Text(text).foregroundStyle(EP.text(.secondary, on: surface))
            Rectangle().fill(EP.hairline).frame(width: EmeraldPearl.Geometry.hairline).padding(.vertical, 10).accessibilityHidden(true)
        }
        .fixedSize()
    }
}

struct EPField: View {
    let title: String
    @Binding var text: String
    var surface: EPSurface? = nil
    var size: EPFieldSize = .standard
    var prefix: String? = nil
    @Environment(\.epSurface) private var inherited

    var body: some View {
        let resolved = surface ?? inherited
        EPFieldBox(surface: resolved, size: size) {
            HStack(spacing: 10) {
                if let prefix { EPFieldPrefix(text: prefix) }
                TextField("", text: $text, prompt: Text(title).foregroundStyle(Color(ep: EmeraldPearl.placeholder(on: resolved))))
                    .foregroundStyle(EP.text(.primary, on: resolved))
            }
        }
        .accessibilityLabel(title)
    }
}

struct EPSearchField: View {
    let title: String
    @Binding var text: String
    var identifier: String? = nil
    var focus: FocusState<Bool>.Binding? = nil
    var onSubmit: (@MainActor () -> Void)? = nil
    var clearIdentifier: String? = nil
    var clearLabel = "Clear search"
    var border: Color? = nil
    var height: CGFloat? = nil

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous)
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
                .accessibilityHidden(true)
            field
            if let clearIdentifier, !text.isEmpty {
                Button { text = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Color(ep: EmeraldPearl.placeholder(on: .green)))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, -12)
                .accessibilityLabel(clearLabel)
                .accessibilityIdentifier(clearIdentifier)
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: height ?? 50)
        .background(shape.fill(EP.white))
        .overlay(shape.strokeBorder(border ?? EP.sage, lineWidth: EmeraldPearl.Geometry.hairline))
    }

    @ViewBuilder private var field: some View {
        let base = TextField("", text: $text, prompt: Text(title).foregroundStyle(Color(ep: EmeraldPearl.placeholder(on: .green))))
            .foregroundStyle(EP.text(.primary, on: .green))
            .submitLabel(.search)
            .onSubmit { onSubmit?() }
            .accessibilityLabel(title)
            .accessibilityIdentifier(identifier ?? "")
        if let focus { base.focused(focus) } else { base }
    }
}

struct EPToggleStyle: ToggleStyle {
    var showLabel = true
    func makeBody(configuration: Configuration) -> some View {
        Button(action: { configuration.isOn.toggle() }) {
            HStack {
                if showLabel {
                    configuration.label
                        .font(.system(size: 17))
                        .foregroundStyle(EP.text(.primary, on: .white))
                    Spacer(minLength: 8)
                }
                RoundedRectangle(cornerRadius: 15.5, style: .continuous)
                .fill(configuration.isOn ? EP.green : EP.line)
                .frame(width: 51, height: 31)
                .overlay(
                    RoundedRectangle(cornerRadius: 15.5, style: .continuous)
                        .strokeBorder(configuration.isOn ? EP.green : Color.clear, lineWidth: 1)
                )
                .overlay(alignment: configuration.isOn ? .trailing : .leading) {
                    Circle()
                        .fill(Color.white)
                        .frame(width: 25, height: 25)
                        .padding(2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("epToggle")
    }
}

struct VamoToggleStyle: ToggleStyle {
    var showLabel = true
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(spacing: 0) {
                if showLabel { configuration.label }
                Spacer(minLength: 8)
                ZStack(alignment: configuration.isOn ? .trailing : .leading) {
                    RoundedRectangle(cornerRadius: 15.5, style: .continuous)
                        .fill(configuration.isOn ? EP.green : EP.line)
                        .frame(width: 51, height: 31)
                    Circle()
                        .fill(Color.white)
                        .frame(width: 25, height: 25)
                        .padding(2)
                }
            }
        }
        .buttonStyle(.plain)
    }
}

struct EPCheck: View {
    let isDone: Bool

    var body: some View {
        let size = EmeraldPearl.Geometry.checkSize
        Circle()
            .strokeBorder(isDone ? EP.green : EP.mint, lineWidth: EmeraldPearl.Geometry.checkBorder)
            .background(Circle().fill(isDone ? EP.green : Color.clear))
            .overlay { if isDone { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(EP.white) } }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

struct EPCheckButton: View {
    let isDone: Bool
    let label: String
    private let action: () -> Void

    init(isDone: Bool, label: String, action: @escaping () -> Void) {
        self.isDone = isDone
        self.label = label
        self.action = action
    }

    var body: some View {
        Button { action() } label: { EPCheck(isDone: isDone).frame(width: 44, height: 44) }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
            .accessibilityValue(isDone ? "Done" : "Not done")
            .accessibilityAddTraits(isDone ? .isSelected : [])
    }
}

private struct EPPinnedBar: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, EmeraldPearl.Geometry.pinnedPadding)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(EP.tintMint, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.pinnedRadius, style: .continuous))
    }
}

private struct EPComposerBar: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .padding(.vertical, 8)
            .background(EP.white)
            .overlay(alignment: .top) { Rectangle().fill(EP.line).frame(height: EmeraldPearl.Geometry.hairline) }
            .environment(\.epSurface, .white)
            .environment(\.epActive, true)
    }
}

struct EPHairline: View {
    @Environment(\.epSurface) private var surface

    var body: some View {
        Rectangle().fill(Color(ep: EmeraldPearl.rowSeparator(on: surface))).frame(height: EmeraldPearl.Geometry.hairline).accessibilityHidden(true)
    }
}

private struct EPRow: ViewModifier {
    func body(content: Content) -> some View {
        content
            .listRowBackground(Color.clear)
            .listRowSeparatorTint(EP.line)
            .listRowInsets(EdgeInsets(top: 0, leading: EmeraldPearl.Geometry.sheetPadding, bottom: 0, trailing: EmeraldPearl.Geometry.sheetPadding))
    }
}

struct EPHeaderDotButton: View {
    let systemName: String
    var dot = false
    var dotLabel: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack(alignment: .topTrailing) {
                EPHeaderCircleFace(systemName: systemName)
                if dot {
                    Circle().fill(SagePaint.destructive).frame(width: 10, height: 10)
                        .overlay(Circle().stroke(Color.white, lineWidth: 2))
                        .padding(.top, 3).padding(.trailing, 3)
                        .accessibilityLabel(dotLabel ?? "")
                }
            }
            .frame(width: 43, height: 43)
        }
        .buttonStyle(.plain)
        .contentShape(Circle())
    }
}

struct EPHeaderCircleFace: View {
    let systemName: String

    var body: some View {
        Image(systemName: systemName)
            .font(.body.weight(.semibold))
            .foregroundStyle(EP.green)
            .frame(width: 43, height: 43)
            .background(Circle().fill(Color.white))
            .overlay(Circle().strokeBorder(EP.hairline, lineWidth: 1))
            .contentShape(Circle())
            .accessibilityHidden(true)
    }
}

struct EPTodayPill: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text("Today")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(EP.green)
                .frame(minWidth: 71, minHeight: 43)
                .background(Capsule().fill(Color.white))
                .overlay(Capsule().strokeBorder(EP.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("calendar.today")
    }
}

struct EPModalTitleBand: View {
    let title: String
    var close: (() -> Void)? = nil
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        HStack {
            Text(title)
                .font(.headline)
                .foregroundStyle(EP.text(.primary, on: .green))
                .accessibilityIdentifier("epSheetTitle")
            Spacer(minLength: 12)
            Button { if let close { close() } else { dismiss() } } label: {
                Text("Close")
                    .font(.headline.weight(.bold))
                    .foregroundStyle(EP.green)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("epSheetClose")
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, minHeight: 51, maxHeight: 51, alignment: .leading)
        .background(EP.hero)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(EP.hairline)
                .frame(height: 1)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
    }
}

private struct EPModalSheet: ViewModifier {
    func body(content: Content) -> some View {
        content
            .presentationBackground(EP.white)
            .presentationCornerRadius(EmeraldPearl.Geometry.modalRadius)
            .presentationDragIndicator(.hidden)
            .environment(\.epSurface, .white)
            .environment(\.epActive, true)
            .environment(\.colorScheme, .light)
            .tint(EP.green)
    }
}

extension View {
    func epText(_ role: EPTextRole = .primary, surface: EPSurface? = nil) -> some View { modifier(EPTextBody(role: role, surface: surface)) }
    func epRow() -> some View { modifier(EPRow()) }
    func epModalSheet() -> some View { modifier(EPModalSheet()) }
    func epNavigationBar() -> some View { modifier(EPNavigationBar()) }
    func epSheetPadding() -> some View { padding(.horizontal, EmeraldPearl.Geometry.sheetPadding) }
    func epPinnedBar() -> some View { modifier(EPPinnedBar()) }
    func epChipLook(selected: Bool, surface: EPSurface? = nil) -> some View { modifier(EPChipLook(selected: selected, surface: surface)) }
    func epComposerBar() -> some View { modifier(EPComposerBar()) }
}

struct EPTabBar: View {
    struct Item: Identifiable {
        let tab: AppTab
        let label: String
        let badge: Int
        var id: AppTab { tab }
    }

    let items: [Item]
    let selected: AppTab
    let select: (AppTab) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(items) { item in
                EPTabBarButton(item: item, selected: item.tab == selected) { select(item.tab) }
            }
        }
        .frame(maxWidth: .infinity)
        .background(EP.white.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Color(ep: EmeraldPearl.tabBar.border)).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tab.bar")
    }
}

private struct EPTabBarButton: View {
    let item: EPTabBar.Item
    let selected: Bool
    let action: () -> Void

    private var tint: Color { selected ? Color(ep: EPColor(EmeraldPearl.tabBar.foreground)) : Color(ep: EmeraldPearl.tabBarUnselected) }

    private var unread: String {
        guard item.badge > 0 else { return "" }
        return item.badge > 99 ? "more than 99 unread" : "\(item.badge) unread"
    }

    var body: some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Image(systemName: item.tab.icon)
                    .font(.system(size: 22))
                    .frame(height: 26)
                    .overlay(alignment: .topTrailing) { badge }
                    .accessibilityHidden(true)
                Text(item.label)
                    .font(.caption2)
                    .accessibilityHidden(true)
                Capsule()
                    .fill(selected ? Color(ep: EPColor(EmeraldPearl.tabBar.indicator)) : Color.clear)
                    .frame(width: EmeraldPearl.Geometry.tabIndicatorWidth, height: EmeraldPearl.Geometry.tabIndicatorHeight)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(tint)
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, minHeight: 49)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.label)
        .accessibilityValue(unread)
        .accessibilityAddTraits(selected ? AccessibilityTraits.isSelected : AccessibilityTraits())
        .accessibilityIdentifier("tab.\(item.tab.rawValue)")
    }

    @ViewBuilder
    private var badge: some View {
        if item.badge > 0 {
            Text(item.badge > 99 ? "99+" : "\(item.badge)")
                .font(.caption2.bold())
                .foregroundStyle(EP.white)
                .fixedSize(horizontal: true, vertical: false)
                .padding(.horizontal, 5)
                .frame(minWidth: 18, minHeight: 18)
                .background(Capsule().fill(EP.red))
                .offset(x: 10, y: 0)
                .accessibilityHidden(true)
        }
    }
}
