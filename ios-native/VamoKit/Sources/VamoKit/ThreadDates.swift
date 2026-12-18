import Foundation

/// Build 83 slice F: per-date series threads + per-viewer date removal (Dev shapes v1, frozen).
/// ThreadView.dates carries the series dates on/after today; messages.threadDates
/// answers the same rows for one thread; hide/restore removes or restores a single
/// date for the calling viewer only. Removed dates never reach `dates` (server-side).
public struct ThreadDate: Decodable, Sendable, Equatable, Identifiable {
    public let date: String
    public let sessionId: String?
    public let dayId: String?
    public let threadId: String?

    public var id: String { date }

    public init(date: String, sessionId: String? = nil, dayId: String? = nil, threadId: String? = nil) {
        self.date = date; self.sessionId = sessionId; self.dayId = dayId; self.threadId = threadId
    }

    private enum Keys: String, CodingKey { case date, sessionId, dayId, threadId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        date = try c.decode(String.self, forKey: .date)
        sessionId = (try? c.decodeIfPresent(String.self, forKey: .sessionId)) ?? nil
        dayId = (try? c.decodeIfPresent(String.self, forKey: .dayId)) ?? nil
        threadId = (try? c.decodeIfPresent(String.self, forKey: .threadId)) ?? nil
    }
}

/// Build 83 slice F: ThreadView.pins stays chronological by origin (server order);
/// records jump keeps pointing at {messageId}.
public struct ThreadPin: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let messageId: String?
    public let originAt: Date

    public init(id: String, messageId: String? = nil, originAt: Date) {
        self.id = id; self.messageId = messageId; self.originAt = originAt
    }

    private enum Keys: String, CodingKey { case id, messageId, originAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        messageId = (try? c.decodeIfPresent(String.self, forKey: .messageId)) ?? nil
        originAt = try c.decode(Date.self, forKey: .originAt)
    }
}

public struct ThreadDatesResult: Decodable, Sendable, Equatable {
    public let dates: [ThreadDate]

    public init(dates: [ThreadDate]) { self.dates = dates }

    private enum Keys: String, CodingKey { case dates }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        dates = (try? c.decodeIfPresent([ThreadDate].self, forKey: .dates)) ?? []
    }
}

public struct ThreadDateInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let date: String
    public init(threadId: String, date: String) { self.threadId = threadId; self.date = date }
}

public struct HideThreadDateResult: Decodable, Sendable, Equatable {
    public let hidden: Bool

    public init(hidden: Bool) { self.hidden = hidden }

    private enum Keys: String, CodingKey { case hidden }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        hidden = (try? c.decodeIfPresent(Bool.self, forKey: .hidden)) ?? false
    }
}

public struct RestoreThreadDateResult: Decodable, Sendable, Equatable {
    public let restored: Bool

    public init(restored: Bool) { self.restored = restored }

    private enum Keys: String, CodingKey { case restored }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        restored = (try? c.decodeIfPresent(Bool.self, forKey: .restored)) ?? false
    }
}

extension Command where Input == ThreadIdInput, Output == ThreadDatesResult { public static var messagesThreadDates: Self { .init("messages.threadDates") } }
extension Command where Input == ThreadDateInput, Output == HideThreadDateResult { public static var messagesHideThreadDate: Self { .init("messages.hideThreadDate") } }
extension Command where Input == ThreadDateInput, Output == RestoreThreadDateResult { public static var messagesRestoreThreadDate: Self { .init("messages.restoreThreadDate") } }

public enum ThreadDateCopy {
    public static let allDates = "All dates"
    public static let removeItem = "Remove this chat…"
    public static let removeConfirm = "Remove for me"
    public static let cancel = "Cancel"
    public static let removeMessage = "Only your chat list changes. The class and everyone else’s messages stay as they are."
    public static let noThreadYet = "No chat yet"

    public static func removeTitle(date: String) -> String { "Remove chat for \(date)?" }
    public static func removedToast(date: String) -> String { "Chat removed for \(date)." }
}

public enum ThreadDates {
    /// Short "Dec 5" label for a YYYY-MM-DD civil date; nil when malformed.
    public static func shortLabel(_ date: String) -> String? {
        ChatEventDates.text(startDate: date, endDate: date)
    }

    /// The row the viewer is currently reading when the open thread is one of
    /// the series' own per-date threads; nil on the series root or when the
    /// thread carries no dates.
    public static func viewed(in dates: [ThreadDate], threadId: String) -> ThreadDate? {
        dates.first { $0.threadId == threadId }
    }

    /// Rows for the series root: every upcoming date, current thread excluded
    /// (it renders as the banner instead). Order is the server order.
    public static func rows(_ dates: [ThreadDate], threadId: String) -> [ThreadDate] {
        dates.filter { $0.threadId != threadId }
    }
}
