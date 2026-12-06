import SwiftUI
import VamoKit

struct AppTint: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.tint(scheme == .light ? Color(hex: CalendarPaletteSpec.accent) : Color.accentColor)
    }
}
