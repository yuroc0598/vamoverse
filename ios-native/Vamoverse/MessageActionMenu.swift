import SwiftUI
import VamoKit

struct MessageActionMenu: View {
    let message: ChatMessage
    let pinned: Bool
    let onReact: (String) -> Void
    let onCard: (MessageActions.Card) -> Void

    private var cards: [MessageActions.Card] { MessageActions.cards(message, pinned: pinned) }

    static func boxHeight(message: ChatMessage) -> CGFloat {
        let rows = ceil(Double(max(MessageActions.cards(message, pinned: false).count, 1)) / 4.0)
        return (message.can?.react == true ? 62 : 8) + rows * 76 + 20
    }

    var body: some View {
        VStack(spacing: 0) {
            if message.can?.react == true {
                HStack(spacing: 2) {
                    ForEach(MessageActions.emojis, id: \.self) { emoji in
                        Button {
                            onReact(emoji)
                        } label: {
                            Text(emoji)
                                .font(.system(size: 30))
                                .frame(width: 44, height: 44)
                                .background(mineEmoji == emoji ? EP.tintMint : Color.clear, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("React \(emoji)")
                        .accessibilityIdentifier("conversation.react.\(emoji)")
                    }
                }
                .padding(.top, 8).padding(.bottom, 4)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                ForEach(cards, id: \.self) { card in
                    Button {
                        onCard(card)
                    } label: {
                        VStack(spacing: 4) {
                            Image(systemName: Self.icon(card)).font(.system(size: 20))
                            Text(Self.title(card)).font(.caption2).lineLimit(1)
                        }
                        .foregroundStyle(card == .delete ? SagePaint.destructive : EP.ink)
                        .frame(maxWidth: .infinity, minHeight: 60)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("conversation.card.\(Self.title(card).lowercased())")
                }
            }
            .padding(.horizontal, 12).padding(.bottom, 12)
        }
        .frame(width: 300)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .shadow(radius: 12)
        .accessibilityIdentifier("conversation.actions")
    }

    private var mineEmoji: String? {
        message.reactions.first(where: { $0.mine })?.emoji
    }

    static func title(_ card: MessageActions.Card) -> String {
        switch card {
        case .quote: "Quote"
        case .copy: "Copy"
        case .edit: "Edit"
        case .delete: "Delete"
        case .pin: GroupDetailsCopy.pin
        case .unpin: GroupDetailsCopy.unpin
        case .report: "Report"
        }
    }

    static func icon(_ card: MessageActions.Card) -> String {
        switch card {
        case .quote: "quote.bubble"
        case .copy: "doc.on.doc"
        case .edit: "pencil"
        case .delete: "trash"
        case .pin: "pin"
        case .unpin: "pin.slash"
        case .report: "flag"
        }
    }
}

struct MessageQuoteBar: View {
    let name: String
    let oneLine: String
    let onClear: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 8) {
                Rectangle().fill(Color(hex: 0x4F7463)).frame(width: 3)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).font(.footnote.weight(.semibold)).foregroundStyle(EP.green).lineLimit(1)
                    Text(oneLine).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 12).padding(.vertical, 6)
            .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            Button {
                onClear()
            } label: {
                Image(systemName: "xmark")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(SagePaint.secondaryText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove quote")
            .accessibilityIdentifier("conversation.quote.clear")
        }
        .padding(.horizontal).padding(.top, 6)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("conversation.quote.bar")
    }
}

struct MessageQuotedLine: View {
    let quote: MessageQuote
    let mine: Bool
    let onJump: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            Rectangle().fill(mine ? EP.white : EP.sage).frame(width: 3)
            VStack(alignment: .leading, spacing: 1) {
                Text(quote.name).font(.caption.weight(.semibold)).foregroundStyle(mine ? EP.white : EP.ink).lineLimit(1)
                Text(MessageActions.quoteLine(quote)).font(.caption).foregroundStyle(mine ? EP.white : SagePaint.secondaryText).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(6)
        .background(mine ? EP.white.opacity(0.2) : Color.clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .contentShape(Rectangle())
        .onTapGesture(perform: onJump)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("conversation.quote.line")
    }
}

struct MessageReactionBadge: View {
    let reactions: [MessageReaction]

    var body: some View {
        if let badge = MessageActions.badge(reactions) {
            Text(badge)
                .font(.caption)
                .padding(.horizontal, 8).padding(.vertical, 3)
                .background(EP.white, in: Capsule())
                .overlay(Capsule().stroke(EP.line, lineWidth: 1))
                .accessibilityLabel("Reactions \(badge)")
                .accessibilityIdentifier("conversation.reactions")
        }
    }
}

struct MessageEditField: View {
    @Binding var text: String
    let onCancel: () -> Void
    let onSave: () -> Void
    @State private var showsEmpty = false

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            TextEditor(text: $text)
                .font(.subheadline)
                .foregroundStyle(EP.ink)
                .frame(minHeight: 68, maxHeight: 140)
                .padding(6)
                .background(EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityIdentifier("conversation.edit.field")
            if showsEmpty {
                Text("Write something, or delete the message.")
                    .font(.footnote)
                    .foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("conversation.edit.empty")
            }
            HStack(spacing: 12) {
                Button {
                    onCancel()
                } label: {
                    Text("Cancel").foregroundStyle(EP.sage).frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("conversation.edit.cancel")
                Button {
                    if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { showsEmpty = true } else { onSave() }
                } label: {
                    Text("Save")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.white)
                        .frame(minWidth: 64, minHeight: 44)
                        .background(EP.green, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .accessibilityIdentifier("conversation.edit.save")
            }
        }
    }
}

struct MenuAnchorKey: PreferenceKey {
    static var defaultValue: [Anchor<CGRect>] { [] }
    static func reduce(value: inout [Anchor<CGRect>], nextValue: () -> [Anchor<CGRect>]) { value.append(contentsOf: nextValue()) }
}

struct ChatBubbleOrEditingLook: ViewModifier {
    let mine: Bool
    let announcement: Bool
    let editing: Bool

    func body(content: Content) -> some View {
        if editing {
            content
                .foregroundStyle(EP.ink)
                .background(EP.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(EP.green, lineWidth: 2))
        } else if announcement {
            content.modifier(ChatBubbleOrAnnouncementLook(mine: mine, announcement: true))
        } else {
            content.modifier(ChatBubbleLook(mine: mine))
        }
    }
}
