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
    static let deep = Color(hex: EmeraldPearl.deep)
    static let mint = Color(hex: EmeraldPearl.mint)
    static let lime = Color(hex: EmeraldPearl.lime)
    static let white = Color(hex: EmeraldPearl.white)
    static let pearl = Color(hex: EmeraldPearl.pearl)
    static let ink = Color(hex: EmeraldPearl.ink)
    static let red = Color(hex: EmeraldPearl.red)
    static let readable = Color(hex: EmeraldPearl.readable)
    static let line = Color(ep: EmeraldPearl.line)

    static var hero: LinearGradient {
        let angle = EmeraldPearl.heroAngleDegrees * .pi / 180
        let dx = sin(angle) / 2, dy = -cos(angle) / 2
        return LinearGradient(stops: EmeraldPearl.heroStops.map { Gradient.Stop(color: Color(hex: $0.hex), location: $0.location) },
                              startPoint: UnitPoint(x: 0.5 - dx, y: 0.5 - dy), endPoint: UnitPoint(x: 0.5 + dx, y: 0.5 + dy))
    }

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
        let hint = surface == .green ? EmeraldPearl.quiet : EPColor(EmeraldPearl.readable)
        if let placeholder { attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(ep: hint)]) }
    }
}

struct EPNavigationBar: ViewModifier {
    func body(content: Content) -> some View {
        content
            .toolbarBackground(EP.hero, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
    }
}

struct EPSheet<Content: View>: View {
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
            .background { EP.sheetShape.fill(EP.white).ignoresSafeArea(.container, edges: .bottom) }
    }
}

struct EPScreen<Controls: View, Trailing: View, Content: View>: View {
    private let title: String?
    private let trailing: Trailing
    private let hasTrailing: Bool
    private let controls: Controls
    private let hasControls: Bool
    private let content: Content

    init(title: String? = nil, @ViewBuilder trailing: () -> Trailing, @ViewBuilder controls: () -> Controls, @ViewBuilder content: () -> Content) {
        self.title = title
        self.trailing = trailing()
        self.hasTrailing = true
        self.controls = controls()
        self.hasControls = true
        self.content = content()
    }

    var body: some View {
        VStack(spacing: 0) {
            if hasControls {
                VStack(alignment: .leading, spacing: EmeraldPearl.Geometry.controlsGap) { controls }
                    .padding(.horizontal, EmeraldPearl.Geometry.headerPadding)
                    .padding(.bottom, EmeraldPearl.Geometry.controlsBottom)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .environment(\.epSurface, .green)
                    .environment(\.epActive, true)
                    .environment(\.colorScheme, .dark)
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .tint(.white)
            }
            EPSheet { content }
        }
        .tint(.white)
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
    init(title: String? = nil, @ViewBuilder controls: () -> Controls, @ViewBuilder content: () -> Content) {
        self.title = title
        self.trailing = EmptyView()
        self.hasTrailing = false
        self.controls = controls()
        self.hasControls = true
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
        self.content = content()
    }
}

struct EPHeader: View {
    let title: String
    var subtitle: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.system(size: 28, weight: .bold))
                .tracking(-0.98)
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

struct EPHero<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        content
            .environment(\.epSurface, .green)
            .environment(\.epActive, true)
            .environment(\.colorScheme, .dark)
            .foregroundStyle(EP.text(.primary, on: .green))
            .tint(.white)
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
    @Environment(\.epSurface) private var inherited
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        let spec = EmeraldPearl.button(role, on: surface ?? inherited, enabled: enabled)
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous)
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(Color(ep: spec.foreground))
            .frame(maxWidth: fillsWidth ? .infinity : nil, minHeight: EmeraldPearl.Geometry.buttonHeight)
            .padding(.horizontal, 16)
            .background(shape.fill(spec.fill.map { Color(ep: $0) } ?? Color.clear))
            .overlay(shape.strokeBorder(spec.border.map { Color(ep: $0) } ?? Color.clear, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .contentShape(shape)
    }
}

struct EPButtonStyle: ButtonStyle {
    var role: EPButtonRole = .primary
    var surface: EPSurface? = nil
    var fillsWidth = true

    func makeBody(configuration: Configuration) -> some View {
        EPButtonBody(configuration: configuration, role: role, surface: surface, fillsWidth: fillsWidth)
    }
}

private struct EPChipBody: View {
    let configuration: ButtonStyleConfiguration
    let selected: Bool
    let surface: EPSurface?
    @Environment(\.epSurface) private var inherited

    var body: some View {
        let spec = EmeraldPearl.chip(selected: selected, on: surface ?? inherited)
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous)
        configuration.label
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color(ep: spec.foreground))
            .padding(.horizontal, 12)
            .frame(minHeight: EmeraldPearl.Geometry.chipHeight)
            .background(shape.fill(spec.fill.map { Color(ep: $0) } ?? Color.clear))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .contentShape(shape)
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
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) { Text(title).lineLimit(1) }
            .buttonStyle(EPChipStyle(selected: selected))
            .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct EPSegmentBody: View {
    let configuration: ButtonStyleConfiguration
    let selected: Bool
    @Environment(\.epSurface) private var surface

    var body: some View {
        let spec = EmeraldPearl.chip(selected: selected, on: surface)
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.segmentButtonRadius, style: .continuous)
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color(ep: spec.foreground))
            .frame(maxWidth: .infinity, minHeight: EmeraldPearl.Geometry.segmentButtonHeight)
            .background(shape.fill(spec.fill.map { Color(ep: $0) } ?? Color.clear))
            .opacity(configuration.isPressed ? 0.85 : 1)
            .contentShape(shape)
    }
}

struct EPSegmented<Value: Hashable>: View {
    @Binding var selection: Value
    let options: [(value: Value, label: String)]
    @Environment(\.epSurface) private var surface

    var body: some View {
        HStack(spacing: EmeraldPearl.Geometry.segmentInset) {
            ForEach(options.indices, id: \.self) { index in
                let option = options[index]
                Button { selection = option.value } label: { Text(option.label).lineLimit(1) }
                    .buttonStyle(EPSegmentStyle(selected: selection == option.value))
                    .accessibilityAddTraits(selection == option.value ? .isSelected : [])
            }
        }
        .padding(EmeraldPearl.Geometry.segmentInset)
        .overlay {
            if surface == .green {
                RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.segmentRadius, style: .continuous)
                    .strokeBorder(Color(ep: EmeraldPearl.greenSegmentBorder), lineWidth: 1)
            }
        }
    }
}

struct EPSegmentStyle: ButtonStyle {
    let selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        EPSegmentBody(configuration: configuration, selected: selected)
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

struct EPField: View {
    let title: String
    @Binding var text: String
    var surface: EPSurface? = nil
    @Environment(\.epSurface) private var inherited

    var body: some View {
        let resolved = surface ?? inherited
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous)
        TextField("", text: $text, prompt: Text(title).foregroundStyle(resolved == .green ? Color(ep: EmeraldPearl.quiet) : EP.readable))
            .foregroundStyle(EP.text(.primary, on: resolved))
            .padding(.horizontal, 12)
            .frame(minHeight: EmeraldPearl.Geometry.fieldHeight)
            .background(shape.fill(resolved == .white ? EP.pearl : Color.clear))
            .overlay(shape.strokeBorder(resolved == .green ? Color(ep: EmeraldPearl.greenFieldBorder) : EP.line, lineWidth: 1))
            .accessibilityLabel(title)
    }
}

struct EPSearchField: View {
    let title: String
    @Binding var text: String

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous)
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Color(ep: EmeraldPearl.quiet)).accessibilityHidden(true)
            TextField("", text: $text, prompt: Text(title).foregroundStyle(Color(ep: EmeraldPearl.quiet)))
                .foregroundStyle(EP.text(.primary, on: .green))
                .submitLabel(.search)
        }
        .padding(.horizontal, 12)
        .frame(minHeight: EmeraldPearl.Geometry.fieldHeight)
        .background(shape.fill(Color(ep: EmeraldPearl.searchFill)))
        .overlay(shape.strokeBorder(Color(ep: EmeraldPearl.greenSearchBorder), lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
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
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) { EPCheck(isDone: isDone).frame(width: 44, height: 44) }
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
            .background(EP.pearl, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.pinnedRadius, style: .continuous))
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

private struct EPModalSheet: ViewModifier {
    func body(content: Content) -> some View {
        content
            .presentationBackground(EP.white)
            .presentationCornerRadius(EmeraldPearl.Geometry.modalRadius)
            .presentationDragIndicator(.visible)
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
    func epComposerBar() -> some View { modifier(EPComposerBar()) }
}

enum EPTabBarAppearance {
    @MainActor static let installed: Void = install()

    @MainActor
    static func install() {
        let appearance = UITabBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = uiColor(EPColor(EmeraldPearl.tabBar.background))
        appearance.shadowColor = uiColor(EmeraldPearl.tabBar.border)
        let white = uiColor(EPColor(EmeraldPearl.tabBar.foreground))
        let item = UITabBarItemAppearance(style: .stacked)
        for state in [item.normal, item.selected, item.disabled, item.focused] {
            state.iconColor = white
            state.titleTextAttributes = [.foregroundColor: white]
            state.badgeBackgroundColor = uiColor(EPColor(EmeraldPearl.red))
            state.badgeTextAttributes = [.foregroundColor: white]
        }
        appearance.stackedLayoutAppearance = item
        appearance.inlineLayoutAppearance = item
        appearance.compactInlineLayoutAppearance = item
        appearance.selectionIndicatorImage = indicatorImage()
        UITabBar.appearance().standardAppearance = appearance
        UITabBar.appearance().scrollEdgeAppearance = appearance
    }

    private static func uiColor(_ color: EPColor) -> UIColor { UIColor(ep: color) }

    @MainActor
    private static func indicatorImage() -> UIImage {
        let screenWidth = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.screen.bounds.width ?? 390
        let size = CGSize(width: screenWidth / CGFloat(AppTab.allCases.count), height: 49)
        let bar = CGSize(width: EmeraldPearl.Geometry.tabIndicatorWidth, height: EmeraldPearl.Geometry.tabIndicatorHeight)
        let image = UIGraphicsImageRenderer(size: size).image { _ in
            uiColor(EPColor(EmeraldPearl.tabBar.indicator)).setFill()
            UIBezierPath(roundedRect: CGRect(x: (size.width - bar.width) / 2, y: 0, width: bar.width, height: bar.height), cornerRadius: bar.height).fill()
        }
        return image.withRenderingMode(.alwaysOriginal)
    }
}
