import SwiftUI
import VamoKit

enum MeLook {
    static let portraitSize: CGFloat = 72
    static let portraitCorner: CGFloat = 12
    static let qrCorner: CGFloat = 8
    static let qrBorder = EP.mint
    static let rowMinHeight: CGFloat = 52
}

struct MePortrait: View {
    let name: String
    let photoUrl: String?
    var circular = false
    var size: CGFloat? = nil
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Avatar(name: name, photoUrl: photoUrl, size: size ?? (scheme == .light ? MeLook.portraitSize : 64),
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
    func body(content: Content) -> some View {
        content
            .background(EP.white, in: RoundedRectangle(cornerRadius: MeLook.qrCorner))
            .overlay(RoundedRectangle(cornerRadius: MeLook.qrCorner).strokeBorder(MeLook.qrBorder, lineWidth: 1))
            .tint(EP.green)
    }
}

struct MeBlockSeparators: ViewModifier {
    let first: Bool
    let last: Bool

    func body(content: Content) -> some View {
        content
            .listRowSeparator(first ? .hidden : .automatic, edges: .top)
            .listRowSeparator(last ? .hidden : .automatic, edges: .bottom)
    }
}

struct MeHubLabel: View {
    let title: String
    let symbol: String

    var body: some View {
        EPRowLabel(title: title, symbol: symbol, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.avatarColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.rowHeight - EmeraldPearl.Geometry.hairline)
    }
}

extension View {
    func meListStyle() -> some View { modifier(MeListStyle()) }
    func meNameFont() -> some View { modifier(MeNameFont()) }
    func meQRLook() -> some View { modifier(MeQRLook()) }
    func meBlockSeparators(first: Bool, last: Bool) -> some View { modifier(MeBlockSeparators(first: first, last: last)) }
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
        case "sessions": "calendar.badge.checkmark"
        case "lessons": "tennis.racket"
        case "hitting": "figure.tennis"
        case "students": "person.2"
        case "publicPage": "globe"
        case "packages": "ticket"
        case "prices": "tag"
        case "cancelRules": "calendar.badge.minus"
        case "start": "paperplane"
        default: nil
        }
    }

    static func symbol(forSettings id: String) -> String {
        switch id {
        case "settings.profile": "person"
        case "settings.homeCourts": "mappin.and.ellipse"
        case "settings.coachGap": "timer"
        case "settings.cancelRules": "calendar.badge.minus"
        case "me.parentalControls": "figure.and.child.holdinghands"
        case "me.notifications": "bell"
        case "me.calendarSync": "calendar"
        default: "circle"
        }
    }

    static let lessons = "tennis.racket"
    static let password = "key"
    static let privacy = "eye"
    static let help = "questionmark.circle"
    static let legal = "doc.text"
    static let signOut = "rectangle.portrait.and.arrow.right"
    static let delete = "trash"
    static let settings = "gearshape"
    static let family = "heart.circle"
    static let progress = "chart.bar"

}
