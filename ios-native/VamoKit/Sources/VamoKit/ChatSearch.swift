import Foundation

public struct ChatSearchSender: Decodable, Sendable, Equatable {
    public let label: String
    public let shownAs: String
    public let mine: Bool

    public init(label: String, shownAs: String, mine: Bool) {
        self.label = label
        self.shownAs = shownAs
        self.mine = mine
    }
}

public struct ChatSearchHit: Decodable, Sendable, Equatable, Identifiable {
    public let messageId: String
    public let text: String
    public let sentAt: Date
    public let sender: ChatSearchSender
    public let mentionSpans: [MentionSpan]?

    public var id: String { messageId }
    public var displayText: AttributedString { MentionText.attributed(body: text, spans: mentionSpans) }
    public var displayString: String { MentionText.plain(body: text, spans: mentionSpans) }

    public init(messageId: String, text: String, sentAt: Date, sender: ChatSearchSender, mentionSpans: [MentionSpan]? = nil) {
        self.messageId = messageId
        self.text = text
        self.sentAt = sentAt
        self.sender = sender
        self.mentionSpans = MentionText.validated(mentionSpans, in: text)
    }

    private enum Keys: String, CodingKey { case messageId, text, sentAt, sender, mentionSpans }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        messageId = try c.decode(String.self, forKey: .messageId)
        text = try c.decode(String.self, forKey: .text)
        sentAt = try c.decode(Date.self, forKey: .sentAt)
        sender = try c.decode(ChatSearchSender.self, forKey: .sender)
        let spans = (try? c.decodeIfPresent([MentionSpan].self, forKey: .mentionSpans)) ?? nil
        mentionSpans = MentionText.validated(spans, in: text)
    }
}

public struct ChatSearchPage: Decodable, Sendable, Equatable {
    public let items: [ChatSearchHit]
    public let next: String?

    public init(items: [ChatSearchHit], next: String?) {
        self.items = items
        self.next = next
    }

    public func appending(_ page: ChatSearchPage) -> ChatSearchPage {
        var seen = Set(items.map(\.messageId))
        var merged = items
        for item in page.items where seen.insert(item.messageId).inserted { merged.append(item) }
        return ChatSearchPage(items: merged, next: page.next)
    }
}

public struct ChatThreadSearchInput: Encodable, Sendable {
    public let threadId: String
    public let q: String
    public let after: String?
    public let limit: Int?

    public init(threadId: String, q: String, after: String? = nil, limit: Int? = nil) {
        self.threadId = threadId
        self.q = q
        self.after = after
        self.limit = limit
    }
}

public struct OpenSearchHitInput: Encodable, Sendable {
    public let threadId: String
    public let messageId: String
    public let before: Int?
    public let after: Int?

    public init(threadId: String, messageId: String, before: Int? = nil, after: Int? = nil) {
        self.threadId = threadId
        self.messageId = messageId
        self.before = before
        self.after = after
    }
}

extension Command where Input == ChatThreadSearchInput, Output == ChatSearchPage { public static var messagesSearchThread: Self { .init("messages.searchThread") } }
extension Command where Input == OpenSearchHitInput, Output == AnchoredWindow { public static var messagesOpenSearchHit: Self { .init("messages.openSearchHit") } }

public enum ChatSearchCopy {
    public static let menu = "Search"
    public static let title = "Search in chat"
    public static let placeholder = "Search in chat"
    public static let submit = "Search"
    public static let idle = "Search is only available in this chat."
    public static let searching = "Searching…"
    public static let none = "No matches."
    public static let more = "Show more"
    public static let moreFailed = "I couldn’t load more messages."
    public static let failed = "I couldn’t search this chat."
    public static let tryAgain = "Try again"
    public static let unavailable = "This chat isn’t available."
    public static let hitUnavailable = "That message isn’t available."
    public static let backToChat = "Back to chat"
    public static let me = "Me"

    public static func line(for hit: ChatSearchHit, when: String) -> String {
        "\(hit.sender.mine ? me : hit.sender.label) · \(when)"
    }
}

public enum ChatSearchPhase: Sendable, Equatable {
    public enum More: Sendable, Equatable { case idle, loading, failed }

    case idle
    case loading
    case results(hits: [ChatSearchHit], next: String?, more: More)
    case failed
    case unavailable
}

public enum ChatSearch {
    public static let queryLimit = 80

    public static func query(_ draft: String) -> String? {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty || trimmed.count > queryLimit ? nil : trimmed
    }

    public static func failure(_ error: APIError) -> ChatSearchPhase {
        error.status == 404 || error.status == 403 ? .unavailable : .failed
    }

    public static func moreFailed(hits: [ChatSearchHit], next: String?, error: APIError) -> ChatSearchPhase {
        let outcome = failure(error)
        if case .failed = outcome { return .results(hits: hits, next: next, more: .failed) }
        return outcome
    }

    public static func appended(_ hits: [ChatSearchHit], _ page: ChatSearchPage) -> [ChatSearchHit] {
        ChatSearchPage(items: hits, next: nil).appending(page).items
    }
}
