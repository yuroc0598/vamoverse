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
    var circular = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Avatar(name: name, photoUrl: photoUrl, size: scheme == .light ? MeLook.portraitSize : 64,
               corner: scheme == .light && !circular ? MeLook.portraitCorner : nil)
            .overlay {
                if scheme == .light {
                    if circular {
                        Circle().stroke(CalendarPalette.line, lineWidth: 1)
                    } else {
                        AvatarClipShape(corner: MeLook.portraitCorner).stroke(CalendarPalette.line, lineWidth: 1)
                    }
                }
            }
            .accessibilityHidden(true)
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

struct HubLabel: View {
    let title: String
    let symbol: String
    var neutralTitle = false

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).foregroundStyle(Color.accentColor).frame(width: 24)
            if neutralTitle {
                Text(title).foregroundStyle(Color.primary)
            } else {
                Text(title)
            }
        }
        .frame(minHeight: 44, alignment: .leading)
    }
}

enum HubSymbol {
    static func symbol(forRow key: String) -> String? {
        switch key {
        case "money": "creditcard"
        case "lessons": "tennis.racket"
        case "hitting": "figure.tennis"
        case "students": "person.2"
        case "publicPage": "globe"
        case "packages": "shippingbox"
        case "prices": "tag"
        case "cancelRules": "nosign"
        case "start": "paperplane"
        default: nil
        }
    }

    static func symbol(forSettings id: String) -> String {
        switch id {
        case "settings.profile": "person.crop.circle"
        case "me.account": "lock.shield"
        case "me.notifications": "gearshape"
        case "me.calendarSync": "calendar"
        default: "circle"
        }
    }
}
