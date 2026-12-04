import SwiftUI
import VamoKit

enum FindLook {
    static let rowMinHeight: CGFloat = 62
    static let rowExtraPadding: CGFloat = 6
    static let fieldRadius: CGFloat = 8
    static let fieldHeight: CGFloat = 44
    static let fieldInset: CGFloat = 10
    static let idleBorder = Color(hex: CalendarPaletteSpec.findIdleBorder)
}

struct FindListStyle: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)
            .tint(scheme == .light ? CalendarPalette.accent : nil)
    }
}

struct FindFieldLook: ViewModifier {
    let focused: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .frame(minHeight: light ? FindLook.fieldHeight : nil)
            .padding(.horizontal, light ? FindLook.fieldInset : 0)
            .background(light ? Color(hex: CalendarPaletteSpec.paper) : Color.clear, in: RoundedRectangle(cornerRadius: FindLook.fieldRadius))
            .overlay(RoundedRectangle(cornerRadius: FindLook.fieldRadius).strokeBorder(light ? (focused ? CalendarPalette.accent : FindLook.idleBorder) : Color.clear, lineWidth: light && focused ? 2 : 1))
    }
}

struct FindRowLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .padding(.vertical, scheme == .light ? FindLook.rowExtraPadding : 0)
            .frame(minHeight: scheme == .light ? FindLook.rowMinHeight : nil)
    }
}

extension View {
    func findListStyle() -> some View { modifier(FindListStyle()) }
    func findFieldLook(focused: Bool) -> some View { modifier(FindFieldLook(focused: focused)) }
    func findRowLook() -> some View { modifier(FindRowLook()) }
}
