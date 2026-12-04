import SwiftUI
import UIKit
import VamoKit

typealias ChatMutedStyle = CalendarMutedStyle

enum ChatLook {
    static let rowAvatarSize: CGFloat = 56
    static let rowAvatarCorner: CGFloat = 9
    static let requestCorner: CGFloat = 7
    static let unread = Color(hex: CalendarPaletteSpec.unread)
    static let composerIdleBorder = Color(hex: CalendarPaletteSpec.composerIdleBorder)
    static let composerFieldIdentifier = "conversation.composer"
}

struct AvatarClipShape: Shape {
    let corner: CGFloat?

    func path(in rect: CGRect) -> Path {
        if let corner { return RoundedRectangle(cornerRadius: corner, style: .continuous).path(in: rect) }
        return Circle().path(in: rect)
    }
}

struct ChatRowAvatar: View {
    let thread: MessageThread
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ChatAvatar(thread: thread, size: scheme == .light ? ChatLook.rowAvatarSize : 44, corner: scheme == .light ? ChatLook.rowAvatarCorner : nil)
    }
}

struct ChatRequestThumb: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ZStack {
            AvatarClipShape(corner: scheme == .light ? ChatLook.requestCorner : nil).fill(scheme == .light ? CalendarPalette.tint : Color.accentColor.opacity(0.15))
            Image(systemName: "person.2.fill").foregroundStyle(scheme == .light ? CalendarPalette.accent : Color.accentColor)
        }
    }
}

struct ChatUnreadDot: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Circle().fill(scheme == .light ? ChatLook.unread : Color.accentColor)
            .overlay(Circle().strokeBorder(scheme == .light ? Color.white : Color.clear, lineWidth: 1))
    }
}

struct ChatBadgeLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .background(scheme == .light ? ChatLook.unread : Color.accentColor, in: Capsule())
            .overlay(Capsule().strokeBorder(scheme == .light ? Color.white : Color.clear, lineWidth: 1))
    }
}

struct ChatNameWeight: ViewModifier {
    let unread: Int
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.fontWeight(unread > 0 ? .bold : (scheme == .light ? .semibold : .medium))
    }
}

struct ChatListStyle: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)
    }
}

struct ChatThreadBackground: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.background(scheme == .light ? CalendarPalette.quiet : Color.clear)
    }
}

struct ChatBubbleLook: ViewModifier {
    let mine: Bool
    @Environment(\.colorScheme) private var scheme

    private var fill: Color {
        if mine { return scheme == .light ? CalendarPalette.accent : Color.accentColor }
        return scheme == .light ? CalendarPalette.surface : Color(.secondarySystemBackground)
    }

    func body(content: Content) -> some View {
        content
            .foregroundStyle(mine ? Color.white : (scheme == .light ? CalendarPalette.ink : Color.primary))
            .background(fill, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(scheme == .light && !mine ? CalendarPalette.line : Color.clear, lineWidth: 1))
    }
}

struct ChatFieldLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @State private var focused = false

    private static func isComposer(_ note: Notification) -> Bool {
        (note.object as? UITextView)?.accessibilityIdentifier == ChatLook.composerFieldIdentifier
    }

    func body(content: Content) -> some View {
        let light = scheme == .light
        let radius: CGFloat = light ? 9 : 18
        let outline: AnyShapeStyle = light ? AnyShapeStyle(focused ? CalendarPalette.accent : ChatLook.composerIdleBorder) : AnyShapeStyle(HierarchicalShapeStyle.quaternary)
        content
            .background(RoundedRectangle(cornerRadius: radius).strokeBorder(outline, lineWidth: light && focused ? 2 : 1))
            .background(light ? Color(hex: CalendarPaletteSpec.paper) : Color.clear, in: RoundedRectangle(cornerRadius: radius))
            .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { if Self.isComposer($0) { focused = true } }
            .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidEndEditingNotification)) { if Self.isComposer($0) { focused = false } }
    }
}

struct ChatComposerBarLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .background(scheme == .light ? AnyShapeStyle(CalendarPalette.surface) : AnyShapeStyle(Material.bar))
            .overlay(alignment: .top) { Rectangle().fill(scheme == .light ? CalendarPalette.line : Color.clear).frame(height: 1) }
    }
}

struct ChatSendTint: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.tint(scheme == .light ? CalendarPalette.accent : nil)
    }
}

extension View {
    func chatBadgeLook() -> some View { modifier(ChatBadgeLook()) }
    func chatNameWeight(unread: Int) -> some View { modifier(ChatNameWeight(unread: unread)) }
    func chatListStyle() -> some View { modifier(ChatListStyle()) }
    func chatThreadBackground() -> some View { modifier(ChatThreadBackground()) }
    func chatBubbleLook(mine: Bool) -> some View { modifier(ChatBubbleLook(mine: mine)) }
    func chatFieldLook() -> some View { modifier(ChatFieldLook()) }
    func chatComposerBarLook() -> some View { modifier(ChatComposerBarLook()) }
    func chatSendTint() -> some View { modifier(ChatSendTint()) }
}
