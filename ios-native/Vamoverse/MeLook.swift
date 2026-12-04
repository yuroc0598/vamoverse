import SwiftUI
import VamoKit

enum MeLook {
    static let portraitSize: CGFloat = 72
    static let portraitCorner: CGFloat = 12
    static let qrCorner: CGFloat = 8
    static let qrBorder = Color(hex: CalendarPaletteSpec.qrBorder)
}

struct MePortrait: View {
    let name: String
    let photoUrl: String?
    let saved: @MainActor () async -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        PhotoButton(playerId: nil, name: name, photoUrl: photoUrl, size: scheme == .light ? MeLook.portraitSize : 64,
                    corner: scheme == .light ? MeLook.portraitCorner : nil, outline: scheme == .light ? CalendarPalette.line : nil, saved: saved)
    }
}

struct MeListStyle: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .scrollContentBackground(light ? .hidden : .automatic)
            .background(light ? CalendarPalette.quiet : Color.clear)
            .listSectionSpacing(light ? .compact : .default)
            .listRowSeparatorTint(light ? CalendarPalette.line : nil)
    }
}

struct MeNameFont: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.font(scheme == .light ? Font.title2.weight(.bold) : Font.title3.weight(.semibold))
    }
}

struct MeQRLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .background(light ? CalendarPalette.tint : Color.clear, in: RoundedRectangle(cornerRadius: MeLook.qrCorner))
            .overlay(RoundedRectangle(cornerRadius: MeLook.qrCorner).strokeBorder(light ? MeLook.qrBorder : Color.clear, lineWidth: 1))
            .tint(light ? CalendarPalette.accent : nil)
    }
}

extension View {
    func meListStyle() -> some View { modifier(MeListStyle()) }
    func meNameFont() -> some View { modifier(MeNameFont()) }
    func meQRLook() -> some View { modifier(MeQRLook()) }
}
