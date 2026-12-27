import Foundation

public struct ThreadDatesInput: Encodable, Sendable {
    public let threadId: String
    public let archived: Bool?
    public init(threadId: String, archived: Bool? = nil) { self.threadId = threadId; self.archived = archived }
}

public struct ThreadSessionInput: Encodable, Sendable {
    public let threadId: String
    public let sessionId: String
    public init(threadId: String, sessionId: String) { self.threadId = threadId; self.sessionId = sessionId }
}

public struct ChatModeInput: Encodable, Sendable {
    public let offeringId: String
    public let chat: String?
    public let archiveAfterWeeks: Int?
    public init(offeringId: String, chat: String? = nil, archiveAfterWeeks: Int? = nil) {
        self.offeringId = offeringId; self.chat = chat; self.archiveAfterWeeks = archiveAfterWeeks
    }
}

extension Call where Input == ThreadDatesInput, Output == ThreadDatesResult { public static var listThreadDates: Self { .init(.listThreadDates) } }
extension Call where Input == ThreadSessionInput, Output == Ignored { public static var hideThreadSession: Self { .init(.hideThreadSession) } }
extension Call where Input == ThreadSessionInput, Output == Ignored { public static var restoreThreadSession: Self { .init(.restoreThreadSession) } }
extension Call where Input == ChatModeInput, Output == OfferingSaved { public static var updateOfferingChat: Self { .init(.updateOffering) } }

public enum ClassChats {
    public static let generalName = "General chat"
    public static let archivedName = "Archived chats"
    public static let dateBoxNote = "Only families booked on this date."
    public static let leftDate = "You’re not booked on this date any more."
    public static let leftChat = "You’re not in this chat any more."

    public static func leftLine(_ thread: Conversation.Thread) -> String {
        thread.kind == "offering" && ThreadDates.viewed(in: thread.dates, threadId: thread.id) != nil ? leftDate : leftChat
    }
    public static let generalBoxNote = "Everyone in this class."
    public static let generalPlaceholder = "Message everyone in this class"
    public static let archivedNotice = "This chat is archived."

    public static func datePlaceholder(_ day: String) -> String { "Message \(day)" }

    public static func parentSuffix(_ parents: [MessageParent]) -> String? {
        let names = parents.map(\.name).filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !names.isEmpty else { return nil }
        if names.count == 1 { return "\(names[0])\u{2019}s parent" }
        let head = names.dropLast().joined(separator: ", ")
        return "\(head) and \(names.last!)\u{2019}s parent"
    }

    public static func authorWithParents(name: String, parents: [MessageParent]?) -> String {
        guard let parents, let suffix = parentSuffix(parents) else { return name }
        return "\(name) · \(suffix)"
    }

    public enum Mode: String, Sendable, Equatable {
        case one
        case dates
    }

    public static let weeksOptions: [(weeks: Int?, label: String)] = [
        (0, "Right after the date"),
        (1, "After 1 week"),
        (2, "After 2 weeks"),
        (4, "After 4 weeks"),
        (8, "After 8 weeks"),
        (nil, "Never"),
    ]

    public static func weeksLabel(_ weeks: Int?) -> String {
        weeksOptions.first { $0.weeks == weeks }?.label ?? "After 2 weeks"
    }

    public static func changeQuestion(to mode: Mode) -> (title: String, message: String) {
        switch mode {
        case .one:
            return ("One chat for all dates?", "General chat becomes the only chat. The chats of single dates are archived.")
        case .dates:
            return ("One chat per date?", "This chat becomes General chat, and each date gets a chat of its own.")
        }
    }

    public static func isSeriesChat(_ thread: MessageThread) -> Bool {
        thread.kind == "offering" && thread.offeringId != nil && thread.sessionId == nil
    }

    public static func comingDates(_ dates: [MessageThread]) -> [MessageThread] {
        dates.filter { $0.past != true }
    }

    public static func modeOf(chat: String?, dates: [ThreadDate]) -> Mode {
        if let chat, let mode = Mode(rawValue: chat) { return mode }
        if !dates.isEmpty, dates.allSatisfy({ $0.threadId == nil && $0.archived == true }) { return .one }
        return .dates
    }

    public static func visibleDates(_ dates: [ThreadDate]) -> [ThreadDate] {
        dates.filter { $0.archived != true }
    }

    public static func comingDateRows(_ dates: [ThreadDate]) -> [ThreadDate] {
        visibleDates(dates).filter { $0.past != true }
    }

    public static func datesPill(_ count: Int) -> String {
        count == 1 ? "1 date" : "\(count) dates"
    }

    public static func expanderLabel(count: Int, expanded: Bool) -> String {
        "\(datesPill(count)) \(expanded ? "▴" : "▾")"
    }

    public static func playersLine(_ count: Int?) -> String? {
        guard let count else { return nil }
        return count == 1 ? "1 player" : "\(count) players"
    }

    public static func dateChatSubtitle(viewed: ThreadDate, players: Int?) -> String? {
        guard let start = viewed.startsAt else { return nil }
        let zone = viewed.timezone ?? TimeZone.current.identifier
        var line = "\(VamoFormat.date(start, timeZone: zone)) · \(VamoFormat.hourTime(start, timeZone: zone))"
        if let kids = playersLine(players) { line += " · \(kids)" }
        return line
    }

    public static func generalSubtitle(dates: [ThreadDate], players: Int?) -> String? {
        guard let first = comingDateRows(dates).first, let start = first.startsAt else { return nil }
        let zone = first.timezone ?? TimeZone.current.identifier
        var line = "\(VamoFormat.weekday(start, timeZone: zone)) \(VamoFormat.hourTime(start, timeZone: zone))"
        if let kids = playersLine(players) { line += " · \(kids)" }
        return line
    }

    public static func settingsTitle(thread: Conversation.Thread, chatMode: String?) -> String {
        guard thread.kind == "offering" else { return thread.title }
        if let viewed = ThreadDates.viewed(in: thread.dates, threadId: thread.id),
           let start = viewed.startsAt, let end = viewed.endsAt {
            let zone = viewed.timezone ?? TimeZone.current.identifier
            return "\(ChatList.seriesBaseTitle(thread.title)) · \(VamoFormat.date(start, timeZone: zone)) · \(VamoFormat.hourRange(start: start, end: end, timeZone: zone))"
        }
        if chatMode == "dates" { return "\(thread.title) · \(generalName)" }
        return thread.title
    }

    public static func chatTop(thread: Conversation.Thread, players: Int?) -> (title: String, subtitle: String?) {
        guard thread.kind == "offering" else { return (thread.title, thread.subtitle) }
        if let viewed = ThreadDates.viewed(in: thread.dates, threadId: thread.id) {
            return (ChatList.seriesBaseTitle(thread.title), dateChatSubtitle(viewed: viewed, players: players) ?? thread.subtitle)
        }
        if let server = thread.subtitle?.trimmingCharacters(in: .whitespacesAndNewlines), !server.isEmpty {
            return (thread.title, server)
        }
        return (thread.title, generalSubtitle(dates: thread.dates, players: players) ?? thread.subtitle)
    }

    public static func orderedDates(_ dates: [MessageThread]) -> [MessageThread] {
        let coming = dates.filter { $0.past != true }.sorted { dateKey($0) < dateKey($1) }
        let past = dates.filter { $0.past == true }.sorted {
            let a = dateKey($0), b = dateKey($1)
            if a == Int.max { return false }
            if b == Int.max { return true }
            return a > b
        }
        return coming + past
    }

    static func dateKey(_ thread: MessageThread) -> Int {
        if let start = thread.sessionStartsAt {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(identifier: "UTC")!
            let parts = calendar.dateComponents([.year, .month, .day], from: start)
            if let year = parts.year, let month = parts.month, let day = parts.day {
                return year * 10000 + month * 100 + day
            }
        }
        return ChatList.sessionDateKey(thread.title) ?? Int.max
    }
}
