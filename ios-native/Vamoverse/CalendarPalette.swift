import SwiftUI
import VamoKit

enum CalendarPalette {
    static let ink = Color(hex: CalendarPaletteSpec.ink)
    static let muted = Color(hex: CalendarPaletteSpec.muted)
    static let line = Color(hex: CalendarPaletteSpec.line)
    static let quiet = Color(hex: CalendarPaletteSpec.quiet)
    static let surface = Color(hex: CalendarPaletteSpec.surface)
    static let accent = Color(hex: CalendarPaletteSpec.accent)
    static let tint = Color(hex: CalendarPaletteSpec.tint)
}

private extension Color {
    init(hex: Int) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: 1)
    }
}

struct CalendarListStyle: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .scrollContentBackground(light ? .hidden : .automatic)
            .background(light ? CalendarPalette.quiet : Color.clear)
            .listSectionSpacing(light ? .compact : .default)
            .listRowSeparatorTint(light ? CalendarPalette.line : nil)
            .tint(light ? CalendarPalette.accent : nil)
    }
}

struct CalendarRowBackground: ViewModifier {
    let isToday: Bool
    let legacyTodayWash: Bool
    @Environment(\.colorScheme) private var scheme

    private var background: Color? {
        if scheme == .light { return isToday ? CalendarPalette.tint : CalendarPalette.surface }
        return legacyTodayWash && isToday ? Color.accentColor.opacity(0.08) : nil
    }

    func body(content: Content) -> some View {
        content.listRowBackground(background)
    }
}

struct CalendarHeaderCase: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if scheme == .light {
            content.textCase(nil)
        } else {
            content
        }
    }
}

struct CalendarInkStyle: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> some ShapeStyle {
        environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.ink) : AnyShapeStyle(HierarchicalShapeStyle.primary)
    }
}

struct CalendarMutedStyle: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> some ShapeStyle {
        environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.muted) : AnyShapeStyle(HierarchicalShapeStyle.secondary)
    }
}

struct CalendarDayTitleStyle: ShapeStyle {
    let isToday: Bool

    func resolve(in environment: EnvironmentValues) -> some ShapeStyle {
        if environment.colorScheme == .light { return AnyShapeStyle(isToday ? CalendarPalette.accent : CalendarPalette.muted) }
        return isToday ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(Color.secondary)
    }
}

extension View {
    func calendarListStyle() -> some View { modifier(CalendarListStyle()) }

    func calendarRowBackground(isToday: Bool = false, legacyTodayWash: Bool = false) -> some View {
        modifier(CalendarRowBackground(isToday: isToday, legacyTodayWash: legacyTodayWash))
    }

    func calendarHeaderCase() -> some View { modifier(CalendarHeaderCase()) }
}
