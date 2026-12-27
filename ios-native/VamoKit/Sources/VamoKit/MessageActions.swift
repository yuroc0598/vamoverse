import Foundation

public struct MessageQuote: Decodable, Sendable, Equatable {
    public let id: String
    public let name: String
    public let oneLine: String
    public let deleted: Bool

    public init(id: String, name: String, oneLine: String, deleted: Bool = false) {
        self.id = id; self.name = name; self.oneLine = oneLine; self.deleted = deleted
    }
}

public struct MessageReaction: Decodable, Sendable, Equatable {
    public let emoji: String
    public let count: Int
    public let mine: Bool

    public init(emoji: String, count: Int, mine: Bool) {
        self.emoji = emoji; self.count = count; self.mine = mine
    }
}

public struct MessageCan: Decodable, Sendable, Equatable {
    public let quote: Bool
    public let react: Bool
    public let edit: Bool
    public let delete: Bool
    public let pin: Bool
    public let report: Bool

    public init(quote: Bool = false, react: Bool = false, edit: Bool = false, delete: Bool = false, pin: Bool = false, report: Bool = false) {
        self.quote = quote; self.react = react; self.edit = edit; self.delete = delete; self.pin = pin; self.report = report
    }

    private enum Keys: String, CodingKey { case quote, react, edit, delete, pin, report }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        quote = (try? c.decodeIfPresent(Bool.self, forKey: .quote)) ?? false
        react = (try? c.decodeIfPresent(Bool.self, forKey: .react)) ?? false
        edit = (try? c.decodeIfPresent(Bool.self, forKey: .edit)) ?? false
        delete = (try? c.decodeIfPresent(Bool.self, forKey: .delete)) ?? false
        pin = (try? c.decodeIfPresent(Bool.self, forKey: .pin)) ?? false
        report = (try? c.decodeIfPresent(Bool.self, forKey: .report)) ?? false
    }

    public var hasMenu: Bool { quote || react || edit || delete || pin || report }
}

public struct MessageParent: Decodable, Sendable, Equatable {
    public let playerId: String
    public let name: String
}

public struct EditMessageInput: Encodable, Sendable {
    public let threadId: String
    public let messageId: String
    public let body: String
    public let mentions: [String]?
    public let mentionSpans: [MentionSpanInput]?
    public let requestId: String
    public init(threadId: String, messageId: String, body: String, mentions: [String]? = nil, mentionSpans: [MentionSpanInput]? = nil, requestId: String = UUID().uuidString.lowercased()) {
        self.threadId = threadId; self.messageId = messageId; self.body = body; self.mentions = mentions; self.mentionSpans = mentionSpans; self.requestId = requestId
    }
}

public struct DeleteMessageInput: Encodable, Sendable {
    public let threadId: String
    public let messageId: String
    public let requestId: String
    public init(threadId: String, messageId: String, requestId: String = UUID().uuidString.lowercased()) {
        self.threadId = threadId; self.messageId = messageId; self.requestId = requestId
    }
}

public struct PutReactionInput: Encodable, Sendable {
    public let threadId: String
    public let messageId: String
    public let emoji: String
    public init(threadId: String, messageId: String, emoji: String) {
        self.threadId = threadId; self.messageId = messageId; self.emoji = emoji
    }
}

public struct DeleteReactionInput: Encodable, Sendable {
    public let threadId: String
    public let messageId: String
    public init(threadId: String, messageId: String) { self.threadId = threadId; self.messageId = messageId }
}

public struct ReactionResult: Decodable, Sendable, Equatable {
    public let messageId: String
    public let reactions: [MessageReaction]
}

extension Call where Input == EditMessageInput, Output == ChatMessage { public static var editMessage: Self { .init(.editMessage) } }
extension Call where Input == DeleteMessageInput, Output == ChatMessage { public static var deleteMessage: Self { .init(.deleteMessage) } }
extension Call where Input == PutReactionInput, Output == ReactionResult { public static var putReaction: Self { .init(.putReaction) } }
extension Call where Input == DeleteReactionInput, Output == ReactionResult { public static var deleteReaction: Self { .init(.deleteReaction) } }

public enum MessageActions {
    public static let emojis = ["👍", "❤️", "😂", "👏", "🎾", "😮"]

    public enum Card: Sendable, Equatable {
        case quote
        case copy
        case edit
        case delete
        case pin
        case unpin
        case report
    }

    public static func cards(_ message: ChatMessage, pinned: Bool) -> [Card] {
        guard !message.deleted else { return [] }
        guard let can = message.can else { return [] }
        if !can.hasMenu {
            return message.mine ? [.copy] : [.copy, .report]
        }
        var out: [Card] = []
        if can.quote { out.append(.quote) }
        out.append(.copy)
        if can.edit, message.broadcast?.deleted != true { out.append(.edit) }
        if can.delete { out.append(.delete) }
        if can.pin { out.append(pinned ? .unpin : .pin) }
        if can.report { out.append(.report) }
        return out
    }

    public static func badge(_ reactions: [MessageReaction]) -> String? {
        guard let top = reactions.max(by: { $0.count < $1.count }) else { return nil }
        return top.count > 1 ? "\(top.emoji) \(top.count)" : top.emoji
    }

    public static func toggle(_ message: ChatMessage, emoji: String) -> Bool {
        message.reactions.first(where: { $0.mine })?.emoji == emoji
    }

    public static func quoteLine(_ quote: MessageQuote) -> String {
        quote.deleted ? "Message deleted" : quote.oneLine
    }

    public static func firstLine(_ text: String) -> String {
        let line = text.split(separator: "\n", omittingEmptySubsequences: false).first.map(String.init) ?? text
        return line.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func deleteTitle(group: Bool, peerFirstName: String?) -> (title: String, message: String) {
        if group { return ("Delete this message?", "It\u{2019}s deleted for everyone in this chat.") }
        return ("Delete this message?", "It\u{2019}s deleted for you and \(peerFirstName ?? "them").")
    }
}

public struct ViewerBroadcastRole: Decodable, Sendable, Equatable {
    public let role: String?
}

extension Call where Input == PlayerProfileInput, Output == ViewerBroadcastRole { public static var getViewerRole: Self { .init(.getPerson) } }

public enum BroadcastLine {
    public static func word(hitter: Bool) -> String { hitter ? "All players" : "All students" }

    public static func suffix(message: ChatMessage, hitter: Bool) -> String? {
        guard message.mine, let broadcast = message.broadcast else { return nil }
        let sent = " · \(word(hitter: hitter))"
        guard broadcast.current == false else { return sent }
        return sent + (broadcast.deleted == true ? " · Deleted for the others" : " · Earlier text")
    }
}
