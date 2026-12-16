import SwiftUI
import UIKit
import VamoKit

struct ChatMutedStyle: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> AnyShapeStyle {
        if environment.epActive { return AnyShapeStyle(EP.text(.secondary, on: .white)) }
        return environment.colorScheme == .light ? AnyShapeStyle(CalendarPalette.muted) : AnyShapeStyle(HierarchicalShapeStyle.secondary)
    }
}

enum ChatLook {
    static let rowAvatarSize: CGFloat = 48
    static let rowAvatarCorner: CGFloat = 7
    static let requestCorner: CGFloat = 7
    static let requestThumbSize: CGFloat = 39
    static let requestTextGap: CGFloat = 9
    static let rowSpacing: CGFloat = 11
    static let rowInsetVertical: CGFloat = 10
    static let rowInsetHorizontal: CGFloat = 14
    static let separatorLeading: CGFloat = 17
    static let titleSize: CGFloat = 15
    static let previewSize: CGFloat = 13
    static let timeSize: CGFloat = 11
    static let eventDateWidth: CGFloat = 132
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
        ChatAvatar(thread: thread, size: scheme == .light ? ChatLook.rowAvatarSize : 44, corner: nil)
    }
}

struct ChatRequestThumb: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    var body: some View {
        ZStack {
            AvatarClipShape(corner: scheme == .light ? ChatLook.requestCorner : nil).fill(ep ? EP.tintMint : (scheme == .light ? CalendarPalette.tint : Color.accentColor.opacity(0.15)))
            Image(systemName: "person.2.fill").foregroundStyle(ep ? EP.green : (scheme == .light ? CalendarPalette.accent : Color.accentColor))
        }
    }
}

struct ChatBadgeLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        content
            .background(ep ? EP.red : (scheme == .light ? ChatLook.unread : Color.accentColor), in: Capsule())
            .overlay(Capsule().strokeBorder(scheme == .light ? Color.white : Color.clear, lineWidth: ep ? 2 : 1))
    }
}

struct ChatNameWeight: ViewModifier {
    let unread: Int
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.fontWeight(unread > 0 ? .bold : (scheme == .light ? .semibold : .medium))
    }
}

struct ChatRowTitleFont: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = ChatLook.titleSize

    func body(content: Content) -> some View {
        if scheme == .light { content.font(.system(size: size)) } else { content }
    }
}

struct ChatRowPreviewFont: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @ScaledMetric(relativeTo: .subheadline) private var size: CGFloat = ChatLook.previewSize

    func body(content: Content) -> some View {
        content.font(scheme == .light ? Font.system(size: size) : Font.subheadline)
    }
}

struct ChatRequestTitle: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = ChatLook.titleSize

    func body(content: Content) -> some View {
        if scheme == .light { content.font(.system(size: size, weight: .semibold)) } else { content.fontWeight(.medium) }
    }
}

struct ChatRowTime: View {
    let at: Date
    @Environment(\.colorScheme) private var scheme
    @ScaledMetric(relativeTo: .caption) private var size: CGFloat = ChatLook.timeSize

    var body: some View {
        if scheme == .light {
            Text(VamoFormat.chatTime(at, timeZone: defaultTimeZone)).font(.system(size: size)).foregroundStyle(ChatMutedStyle()).lineLimit(1).fixedSize(horizontal: true, vertical: false)
        } else {
            Text(VamoFormat.dateTime(at, timeZone: defaultTimeZone)).font(.caption).foregroundStyle(ChatMutedStyle())
        }
    }
}

struct ChatRowEventDates: View {
    let text: String
    let spoken: String?
    @Environment(\.colorScheme) private var scheme
    @ScaledMetric(relativeTo: .caption) private var size: CGFloat = ChatLook.timeSize
    @ScaledMetric(relativeTo: .caption) private var width: CGFloat = ChatLook.eventDateWidth

    var body: some View {
        Text(text)
            .font(scheme == .light ? Font.system(size: size) : Font.caption)
            .foregroundStyle(ChatMutedStyle())
            .multilineTextAlignment(.trailing)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: width, alignment: .trailing)
            .layoutPriority(1)
            .accessibilityLabel(spoken ?? text)
            .accessibilityIdentifier("chat.row.eventDates")
    }
}

struct ChatRowMetrics: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if scheme == .light {
            content
                .listRowInsets(EdgeInsets(top: ChatLook.rowInsetVertical, leading: ChatLook.rowInsetHorizontal, bottom: ChatLook.rowInsetVertical, trailing: ChatLook.rowInsetHorizontal))
                .alignmentGuide(.listRowSeparatorLeading) { _ in ChatLook.separatorLeading }
        } else {
            content
        }
    }
}

struct ChatRowIndicator: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if scheme == .light, #available(iOS 18.0, *) { content.navigationLinkIndicatorVisibility(.hidden) } else { content }
    }
}

struct ChatRequestButtonLook: ViewModifier {
    let primary: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if scheme == .light {
            content.buttonStyle(TodoActionStyle(primary: primary))
        } else if primary {
            content.buttonStyle(.borderedProminent)
        } else {
            content.buttonStyle(.bordered)
        }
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
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        content.background(scheme == .light && !ep ? CalendarPalette.quiet : Color.clear)
    }
}

struct AnnouncementBubbleLook: ViewModifier {
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: GroupLookSpec.announcementBubbleCorner)
        content
            .foregroundStyle(EP.ink)
            .background(EP.tintMint, in: shape)
            .overlay(alignment: .leading) { Rectangle().fill(EP.green).frame(width: GroupLookSpec.announcementBarWidth) }
            .clipShape(shape)
            .overlay(shape.strokeBorder(EP.sage, lineWidth: 1))
    }
}

struct ChatBubbleOrAnnouncementLook: ViewModifier {
    let mine: Bool
    let announcement: Bool

    func body(content: Content) -> some View {
        if announcement { content.modifier(AnnouncementBubbleLook()) } else { content.modifier(ChatBubbleLook(mine: mine)) }
    }
}

struct ChatFractionalWidth: Layout {
    enum Mode { case exact, cap }

    let fraction: Double
    let mode: Mode
    let edge: ChatRowGeometry.Edge

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let container = proposal.width.map(Double.init)
        let allowed = container.map { ChatRowGeometry.childWidth(container: $0, fraction: fraction) }
        let size = child.sizeThatFits(ProposedViewSize(width: allowed.map { CGFloat($0) }, height: proposal.height))
        return CGSize(width: container.map { CGFloat($0) } ?? size.width, height: size.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let child = subviews.first else { return }
        let allowed = ChatRowGeometry.childWidth(container: Double(bounds.width), fraction: fraction)
        let natural = child.sizeThatFits(ProposedViewSize(width: CGFloat(allowed), height: bounds.height))
        let width = ChatRowGeometry.placedWidth(natural: Double(natural.width), allowed: allowed, exact: mode == .exact)
        let x = ChatRowGeometry.originX(container: Double(bounds.width), width: width, edge: edge)
        child.place(at: CGPoint(x: bounds.minX + CGFloat(x), y: bounds.minY), anchor: .topLeading, proposal: ProposedViewSize(width: CGFloat(width), height: bounds.height))
    }
}

struct ChatRowWidth<Content: View>: View {
    enum Kind {
        case strip
        case message(mine: Bool)
    }

    let kind: Kind
    let content: Content
    @Environment(\.colorScheme) private var scheme

    init(kind: Kind, @ViewBuilder content: () -> Content) {
        self.kind = kind
        self.content = content()
    }

    var body: some View {
        switch (kind, scheme == .light) {
        case (.strip, true):
            ChatFractionalWidth(fraction: ChatRowSpec.stripFraction, mode: .exact, edge: .center) { content }
        case (.strip, false):
            content
        case (.message(let mine), true):
            ChatFractionalWidth(fraction: ChatRowSpec.rowFraction, mode: .cap, edge: mine ? .trailing : .leading) { content }
        case (.message(let mine), false):
            content.frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
        }
    }
}

struct ChatUpdateStripLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        if scheme == .light {
            content
                .padding(.horizontal, ChatRowSpec.stripPaddingHorizontal)
                .padding(.vertical, ChatRowSpec.stripPaddingVertical)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .foregroundStyle(ep ? EP.ink : Color(hex: ChatRowSpec.stripInk))
                .background(ep ? EP.tintMint : Color(hex: ChatRowSpec.stripFill), in: RoundedRectangle(cornerRadius: ChatRowSpec.stripRadius))
        } else {
            content
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.horizontal, 12)
        }
    }
}

struct ChatAuthorLook: ViewModifier {
    let mine: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        if scheme == .light {
            content.font(.caption2.weight(.semibold)).foregroundStyle(ep ? (mine ? EP.white : EP.readable) : Color(hex: mine ? ChatRowSpec.authorMine : ChatRowSpec.authorIncoming))
        } else {
            content.font(.caption.weight(.semibold)).opacity(0.85)
        }
    }
}

struct DirectSettingsListLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        if scheme == .light {
            content
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .background(ep ? Color.clear : CalendarPalette.quiet)
                .listRowSeparatorTint(ep ? EP.line : CalendarPalette.line)
        } else {
            content
        }
    }
}

struct DirectSettingsRowLook: ViewModifier {
    let icon: String?
    let position: DirectSettingsPosition?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep
    @ScaledMetric(relativeTo: .body) private var minHeight = DirectSettingsSpec.rowMinHeight

    func body(content: Content) -> some View {
        if scheme == .light {
            HStack(spacing: DirectSettingsSpec.iconGap) {
                if let icon {
                    Image(systemName: icon)
                        .foregroundStyle(ep ? EP.green : CalendarPalette.accent)
                        .frame(width: DirectSettingsSpec.iconColumn)
                        .accessibilityHidden(true)
                }
                content
            }
            .frame(minHeight: minHeight)
            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 18))
            .listRowBackground(ep ? Color.clear : CalendarPalette.surface)
            .listRowSeparator(position?.isFirst == true ? .hidden : .automatic, edges: .top)
            .listRowSeparator(position?.isLast == true ? .hidden : .automatic, edges: .bottom)
            .alignmentGuide(.listRowSeparatorLeading) { _ in ChatLook.separatorLeading }
        } else {
            content
        }
    }
}

struct DirectSettingsLabelStyle: LabelStyle {
    @Environment(\.epActive) private var ep

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: DirectSettingsSpec.iconGap) {
            configuration.icon
                .foregroundStyle(ep ? EP.green : CalendarPalette.accent)
                .frame(width: DirectSettingsSpec.iconColumn)
                .accessibilityHidden(true)
            configuration.title
        }
    }
}

struct DirectSettingsLabel: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if scheme == .light { content.labelStyle(DirectSettingsLabelStyle()) } else { content }
    }
}

struct ChatBubbleLook: ViewModifier {
    let mine: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    private var fill: Color {
        if ep {
            if mine { return EP.green }
            return scheme == .light ? Color(hex: 0xF2F4F3) : Color(.secondarySystemBackground)
        }
        if mine { return scheme == .light ? CalendarPalette.accent : Color.accentColor }
        return scheme == .light ? CalendarPalette.surface : Color(.secondarySystemBackground)
    }

    @ViewBuilder
    private func tinted(_ content: Content) -> some View {
        if mine && ep { content.tint(EP.white) } else { content }
    }

    func body(content: Content) -> some View {
        tinted(content)
            .foregroundStyle(mine ? (ep ? EP.white : Color.white) : (ep ? EP.ink : (scheme == .light ? CalendarPalette.ink : Color.primary)))
            .background(fill, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(!mine && ep ? EP.hairline : (scheme == .light && !mine && !ep ? CalendarPalette.line : Color.clear), lineWidth: 1))
    }
}

struct ChatFieldLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep
    @State private var focused = false

    private static func isComposer(_ note: Notification) -> Bool {
        (note.object as? UITextView)?.accessibilityIdentifier == ChatLook.composerFieldIdentifier
    }

    func body(content: Content) -> some View {
        let light = scheme == .light
        let radius: CGFloat = light ? 9 : 18
        let idle: Color = ep ? Color(ep: EmeraldPearl.fieldBoundary(on: .white)) : ChatLook.composerIdleBorder
        let outline: AnyShapeStyle = light ? AnyShapeStyle(focused ? (ep ? EP.green : CalendarPalette.accent) : idle) : AnyShapeStyle(HierarchicalShapeStyle.quaternary)
        content
            .background(RoundedRectangle(cornerRadius: radius).strokeBorder(outline, lineWidth: light && focused ? 2 : 1))
            .background(light ? (ep ? EP.white : Color(hex: CalendarPaletteSpec.paper)) : Color.clear, in: RoundedRectangle(cornerRadius: radius))
            .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { if Self.isComposer($0) { focused = true } }
            .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidEndEditingNotification)) { if Self.isComposer($0) { focused = false } }
    }
}

struct ChatComposerBarLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        content
            .background(scheme == .light ? AnyShapeStyle(ep ? EP.white : CalendarPalette.surface) : AnyShapeStyle(Material.bar))
            .overlay(alignment: .top) { Rectangle().fill(scheme == .light ? (ep ? EP.line : CalendarPalette.line) : Color.clear).frame(height: 1) }
    }
}

struct ChatSendTint: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        content.tint(scheme == .light ? (ep ? EP.green : CalendarPalette.accent) : nil)
    }
}

extension View {
    func chatBadgeLook() -> some View { modifier(ChatBadgeLook()) }
    func chatNameWeight(unread: Int) -> some View { modifier(ChatNameWeight(unread: unread)) }
    func chatListStyle() -> some View { modifier(ChatListStyle()) }
    func chatRowTitleFont() -> some View { modifier(ChatRowTitleFont()) }
    func chatRowPreviewFont() -> some View { modifier(ChatRowPreviewFont()) }
    func chatRequestTitle() -> some View { modifier(ChatRequestTitle()) }
    func chatRowMetrics() -> some View { modifier(ChatRowMetrics()) }
    func chatRowIndicator() -> some View { modifier(ChatRowIndicator()) }
    func chatRequestButton(primary: Bool) -> some View { modifier(ChatRequestButtonLook(primary: primary)) }
    func chatThreadBackground() -> some View { modifier(ChatThreadBackground()) }
    func chatBubbleLook(mine: Bool) -> some View { modifier(ChatBubbleLook(mine: mine)) }
    func chatUpdateStripLook() -> some View { modifier(ChatUpdateStripLook()) }
    func directSettingsList() -> some View { modifier(DirectSettingsListLook()) }
    func directSettingsRow(icon: String?, position: DirectSettingsPosition?) -> some View { modifier(DirectSettingsRowLook(icon: icon, position: position)) }
    func directSettingsLabel() -> some View { modifier(DirectSettingsLabel()) }
    func chatAuthorLook(mine: Bool) -> some View { modifier(ChatAuthorLook(mine: mine)) }
    func chatBubbleOrAnnouncementLook(mine: Bool, announcement: Bool) -> some View { modifier(ChatBubbleOrAnnouncementLook(mine: mine, announcement: announcement)) }
    func chatFieldLook() -> some View { modifier(ChatFieldLook()) }
    func chatComposerBarLook() -> some View { modifier(ChatComposerBarLook()) }
    func chatSendTint() -> some View { modifier(ChatSendTint()) }
}

extension View {
    func chatScreen() -> some View { EPScreen { self } }
}

struct ChatUpdateStripText: View {
    let when: String
    let titles: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    var body: some View {
        if scheme == .light {
            var count = AttributedString(when)
            var summary = AttributedString(titles)
            count.font = .footnote.weight(.semibold)
            summary.font = .footnote
            count.foregroundColor = ep ? EP.ink : Color(hex: ChatRowSpec.stripStrong)
            summary.foregroundColor = ep ? EP.readable : Color(hex: ChatRowSpec.stripInk)
            return Text(count + summary)
        }
        return (Text(when).fontWeight(.semibold) + Text(titles)).font(.footnote)
    }
}
