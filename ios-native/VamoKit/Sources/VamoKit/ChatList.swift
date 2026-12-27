import Foundation

public struct ChatSections: Sendable, Equatable {
    public let threads: [MessageThread]
    public var isEmpty: Bool { threads.isEmpty }
}

public struct ChatSeriesGroup: Sendable, Equatable, Identifiable {
    public let offeringId: String
    public let title: String
    public let series: MessageThread?
    public let dates: [MessageThread]
    public var id: String { offeringId }
    public var unread: Int { dates.reduce(series?.unread ?? 0) { $0 + $1.unread } }
    public var latest: MessageThread? { ([series].compactMap { $0 } + dates).max(by: { ($0.lastMessageAt ?? .distantPast) < ($1.lastMessageAt ?? .distantPast) }) }
}

public enum ChatThreadRow: Sendable, Equatable, Identifiable {
    case thread(MessageThread)
    case series(ChatSeriesGroup)
    public var id: String {
        switch self {
        case .thread(let thread): return thread.id
        case .series(let group): return "series:" + group.offeringId
        }
    }
}

public enum ChatSwipe: Sendable, Equatable, Hashable {
    case read
    case unread
    case delete
    case mute
    case unmute

    public var label: String {
        switch self {
        case .read: "Read"
        case .unread: "Unread"
        case .delete: "Delete"
        case .mute: "Mute"
        case .unmute: "Unmute"
        }
    }
}

public enum ChatList {
    public static let adultGroupKind = "adult_group"
    public static let groupKinds: Set<String> = ["offering", "event", "group", adultGroupKind]
    public static let oneToOneKinds: Set<String> = ["direct", "pair"]

    public static func isGroup(_ kind: String) -> Bool { groupKinds.contains(kind) }
    public static func isKnownKind(_ kind: String) -> Bool { groupKinds.contains(kind) || oneToOneKinds.contains(kind) }

    public static func sections(_ threads: [MessageThread]) -> ChatSections {
        ChatSections(threads: threads)
    }

    public static let mePrefix = "You: "

    public static func preview(_ thread: MessageThread) -> String {
        guard isKnownKind(thread.kind) else { return "" }
        guard let last = thread.lastMessage else { return "No messages yet" }
        let resolved = MentionText.plain(body: last, spans: thread.mentionSpans)
        return thread.lastMessageMine ? mePrefix + resolved : resolved
    }

    public static func emptyText(searching: Bool) -> String { searching ? "No matches." : "No chats yet." }

    public static func requestsTitle(count: Int?) -> String { count.map { "Requests (\($0))" } ?? "Requests" }

    public static let requestedHeader = "Requested"
    public static let waiting = "Waiting"

    public struct RequestedRow: Sendable, Equatable, Identifiable {
        public let id: String
        public let name: String
        public let photoUrl: String?
    }

    public static func requested(_ requests: ConnectionRequests?) -> [RequestedRow] {
        (requests?.outgoing ?? []).map { RequestedRow(id: $0.requestId, name: $0.person.name, photoUrl: $0.person.photoUrl) }
    }

    public static func unreadBadge(_ thread: MessageThread) -> String? {
        guard thread.unread > 0 else { return nil }
        return thread.unread > 99 ? "99+" : String(thread.unread)
    }

    public static func rightSwipe(_ thread: MessageThread) -> ChatSwipe? {
        guard isKnownKind(thread.kind) else { return nil }
        return thread.unread > 0 ? .read : .unread
    }

    public static func muteRow(_ thread: MessageThread) -> ChatSwipe? {
        guard isKnownKind(thread.kind) else { return nil }
        return thread.muted ? .unmute : .mute
    }

    public static func leftSwipe(_ thread: MessageThread) -> ChatSwipe? {
        guard isKnownKind(thread.kind), thread.swipeLeft == "delete" else { return nil }
        return .delete
    }

    public static func menuRows(_ thread: MessageThread) -> [ChatSwipe] {
        [rightSwipe(thread), muteRow(thread), leftSwipe(thread)].compactMap { $0 }
    }

    public static func firstName(_ title: String) -> String { title.split(separator: " ").first.map(String.init) ?? title }

    public static func deleteTitle(_ thread: MessageThread) -> String {
        if isPerDate(thread) { return "Delete \(dateLabel(thread.title))?" }
        return isGroup(thread.kind) ? "Delete \(thread.title)?" : "Delete your chat with \(firstName(thread.title))?"
    }

    public static func isPerDate(_ thread: MessageThread) -> Bool {
        thread.kind == "offering" && thread.sessionId != nil && thread.offeringId != nil
    }

    public static func dateLabel(_ title: String) -> String {
        title.split(separator: "·").last.map { $0.trimmingCharacters(in: .whitespaces) } ?? title
    }

    public static let sessionMonths = ["Jan": 1, "Feb": 2, "Mar": 3, "Apr": 4, "May": 5, "Jun": 6, "Jul": 7, "Aug": 8, "Sep": 9, "Oct": 10, "Nov": 11, "Dec": 12]

    public static func sessionDateKey(_ title: String, now: Date = Date()) -> Int? {
        let words = dateLabel(title).split(separator: " ")
        let tail = words.count == 3 ? Array(words.dropFirst()) : Array(words)
        guard tail.count == 2, let month = sessionMonths[String(tail[0])], let day = Int(tail[1]) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let year = calendar.component(.year, from: now)
        guard let candidate = calendar.date(from: DateComponents(year: year, month: month, day: day)) else { return nil }
        let resolved = candidate < now.addingTimeInterval(-180 * 24 * 3600) ? year + 1 : year
        return resolved * 10000 + month * 100 + day
    }

    public static func seriesBaseTitle(_ title: String) -> String {
        let parts = title.split(separator: "·")
        guard parts.count > 1 else { return title }
        return parts.dropLast().joined(separator: "·").trimmingCharacters(in: .whitespaces)
    }

    public static func childDateTitle(_ title: String) -> String {
        let parts = title.split(separator: "·").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard parts.count > 1 else { return title }
        return parts.dropFirst().joined(separator: " · ")
    }

    public static func childRowTitle(title: String, startsAt: Date?, endsAt: Date?, timeZone: String?) -> String {
        guard let start = startsAt else { return childDateTitle(title) }
        let zone = timeZone ?? TimeZone.current.identifier
        return "\(VamoFormat.date(start, timeZone: zone)) · \(VamoFormat.compactRange(start: start, end: endsAt ?? start, timeZone: zone))"
    }

    public static func chatThreadRows(_ threads: [MessageThread]) -> [ChatThreadRow] {
        var order: [String] = []
        var dated: [String: [(MessageThread, Int)]] = [:]
        var series: [String: (MessageThread, Int)] = [:]
        var singles: [(ChatThreadRow, Int)] = []
        for (index, thread) in threads.enumerated() {
            if let offeringId = thread.offeringId, ClassChats.isSeriesChat(thread) {
                if series[offeringId] == nil { series[offeringId] = (thread, index) }
                if !order.contains(offeringId) { order.append(offeringId) }
                continue
            }
            guard isPerDate(thread), let offeringId = thread.offeringId else {
                singles.append((.thread(thread), index))
                continue
            }
            dated[offeringId, default: []].append((thread, index))
            if !order.contains(offeringId) { order.append(offeringId) }
        }
        var rows = singles
        for offeringId in order {
            let members = dated[offeringId] ?? []
            let dates = ClassChats.orderedDates(members.map(\.0))
            let seriesThread = series[offeringId]?.0
            let first = (members.map(\.1) + [series[offeringId]?.1]).compactMap { $0 }.min() ?? Int.max
            if dates.isEmpty, let single = seriesThread {
                rows.append((.series(ChatSeriesGroup(offeringId: offeringId, title: single.title, series: single, dates: [])), first))
            } else if dates.count == 1, seriesThread == nil {
                rows.append((.thread(dates[0]), members[0].1))
            } else if !dates.isEmpty {
                let title = seriesThread?.title ?? seriesBaseTitle(dates[0].title)
                rows.append((.series(ChatSeriesGroup(offeringId: offeringId, title: title, series: seriesThread, dates: dates)), first))
            }
        }
        return rows.sorted { $0.1 < $1.1 }.map(\.0).filter {
            if case .series(let group) = $0 { return !group.dates.isEmpty || group.series != nil }
            return true
        }
    }

    public static func deleteMessage(_ thread: MessageThread) -> String {
        isGroup(thread.kind) ? "Only from your list. It comes back if someone posts." : "Only from your list. It comes back if \(firstName(thread.title)) writes."
    }

    public static func deletedToast(_ thread: MessageThread) -> String {
        isGroup(thread.kind) ? "Deleted for you. It comes back if someone posts." : "Deleted for you. It comes back if \(firstName(thread.title)) writes."
    }

    public static func muteToast(muted: Bool) -> String { muted ? "Muted. No notifications from this group." : "Unmuted." }

    public static func initials(_ title: String) -> String {
        title.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }

    public static func avatarHue(_ seed: String) -> Double {
        var hash: UInt32 = 2_166_136_261
        for byte in seed.utf8 { hash = (hash ^ UInt32(byte)) &* 16_777_619 }
        return Double(hash % 360) / 360
    }

    public static func usesGeneratedAvatar(_ thread: MessageThread) -> Bool { !oneToOneKinds.contains(thread.kind) || thread.photoUrl == nil }
}

public struct SearchThreadsInput: Encodable, Sendable {
    public let q: String
    public let cursor: String?
    public init(q: String, cursor: String? = nil) { self.q = q; self.cursor = cursor }
}

public struct ChatSearchInput: Encodable, Sendable {
    public let q: String
    public init(q: String) { self.q = q }
}

public struct ChatTarget: Decodable, Sendable, Equatable {
    public let providerId: String?
    public let playerId: String?
    public let userId: String?

    public var start: StartThreadInput? {
        if let providerId { return StartThreadInput(providerId: providerId) }
        if let playerId { return StartThreadInput(playerId: playerId) }
        if let userId { return StartThreadInput(userId: userId) }
        return nil
    }
}

public struct FoundPerson: Decodable, Sendable, Equatable, Identifiable {
    public typealias Target = ChatTarget
    public let name: String
    public let username: String
    public let playerId: String?
    public let area: String?
    public let ntrp: Double?
    public let utr: Double?
    public let roleLabel: String?
    public let showUsername: Bool?
    public let target: Target
    public var id: String { username }

    public var start: StartThreadInput? { target.start }

    private enum Keys: String, CodingKey { case name, username, playerId, area, ntrp, utr, roleLabel, showUsername, target }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        name = try c.decode(String.self, forKey: .name)
        username = try c.decode(String.self, forKey: .username)
        playerId = try c.decodeIfPresent(String.self, forKey: .playerId)
        area = try c.decodeIfPresent(String.self, forKey: .area)
        ntrp = PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)
        utr = PlayerPickerModel.decodeNtrp(c, forKey: .utr)
        roleLabel = try c.decodeIfPresent(String.self, forKey: .roleLabel)
        showUsername = try c.decodeIfPresent(Bool.self, forKey: .showUsername)
        target = try c.decode(Target.self, forKey: .target)
    }
}

public struct ChatSearchResult: Decodable, Sendable, Equatable {
    public let threads: [MessageThread]
    public let people: [FoundPerson]
    public let nextCursor: String?

    public init(threads: [MessageThread], people: [FoundPerson], nextCursor: String? = nil) {
        self.threads = threads
        self.people = people
        self.nextCursor = nextCursor
    }
}

public struct ThreadUnreadInput: Encodable, Sendable {
    public let threadId: String
    public let unread: Bool
    public init(threadId: String, unread: Bool) { self.threadId = threadId; self.unread = unread }
}

public struct ThreadMuteInput: Encodable, Sendable {
    public let threadId: String
    public let muted: Bool
    public init(threadId: String, muted: Bool) { self.threadId = threadId; self.muted = muted }
}

public struct ThreadHideInput: Encodable, Sendable {
    public let threadId: String
    public init(threadId: String) { self.threadId = threadId }
}

public struct ThreadUnreadResult: Decodable, Sendable, Equatable { public let unread: Bool }
public struct ThreadMuteResult: Decodable, Sendable, Equatable { public let muted: Bool }
public struct ThreadHideResult: Decodable, Sendable, Equatable { public let hidden: Bool }

public struct ConnectionPerson: Decodable, Sendable, Equatable {
    public let userId: String
    public let name: String
    public let username: String
    public let photoUrl: String?
    public let roleLabel: String
    public let city: String?
}

public struct ConnectionRequests: Decodable, Sendable, Equatable {
    public struct Incoming: Decodable, Sendable, Equatable, Identifiable {
        public let requestId: String
        public let person: ConnectionPerson
        public let note: String?
        public let sentAt: Date
        public var id: String { requestId }
    }
    public struct Outgoing: Decodable, Sendable, Equatable, Identifiable {
        public let requestId: String
        public let person: ConnectionPerson
        public let sentAt: Date
        public var id: String { requestId }
    }
    public struct Past: Decodable, Sendable, Equatable, Identifiable {
        public let requestId: String
        public let person: ConnectionPerson
        public let note: String?
        public let status: String
        public let direction: String
        public let decidedAt: Date
        public var id: String { requestId }
    }
    public let incoming: [Incoming]
    public let outgoing: [Outgoing]
    public let past: [Past]

    public init(incoming: [Incoming], outgoing: [Outgoing], past: [Past] = []) {
        self.incoming = incoming
        self.outgoing = outgoing
        self.past = past
    }
}

extension ConnectionRequests {
    private enum CodingKeys: String, CodingKey { case incoming, outgoing, past }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        incoming = try c.decode([Incoming].self, forKey: .incoming)
        outgoing = try c.decode([Outgoing].self, forKey: .outgoing)
        past = try c.decodeIfPresent([Past].self, forKey: .past) ?? []
    }
}

extension Call where Input == SearchThreadsInput, Output == ChatSearchResult { public static var searchThreads: Self { .init(.searchThreads) } }
extension Call where Input == ThreadUnreadInput, Output == ThreadUnreadResult { public static var markThreadUnread: Self { .init(.markThreadUnread) } }
extension Call where Input == ThreadMuteInput, Output == ThreadMuteResult { public static var muteThread: Self { .init(.muteThread) } }
extension Call where Input == ThreadHideInput, Output == Ignored { public static var hideThread: Self { .init(.hideThread) } }
extension Call where Input == NoInput, Output == ConnectionRequests { public static var listConnectionRequests: Self { .init(.listConnectionRequests) } }

public struct ChatSearchGate: Sendable, Equatable {
    public private(set) var generation = 0
    public private(set) var query = ""

    public init() {}

    @discardableResult
    public mutating func begin(_ query: String) -> Int {
        generation += 1
        self.query = query
        return generation
    }

    public func accepts(_ token: Int, for current: String) -> Bool { token == generation && current == query }

    public static func afterQuietRefresh(current: ChatSearchResult, outcome: Result<ChatSearchResult, APIError>) -> ChatSearchResult {
        if case .success(let fresh) = outcome { return fresh }
        return current
    }

    public static func apply(_ result: ChatSearchResult, after change: ThreadChange) -> ChatSearchResult {
        switch change {
        case .hidden(let id):
            ChatSearchResult(threads: result.threads.filter { $0.id != id }, people: result.people)
        case .unread(let id, let unread):
            ChatSearchResult(threads: result.threads.map { $0.id == id ? $0.with(unread: unread ? max($0.unread, 1) : 0) : $0 }, people: result.people)
        case .muted(let id, let muted):
            ChatSearchResult(threads: result.threads.map { $0.id == id ? $0.with(muted: muted, swipeLeft: $0.swipeLeft == "delete" ? "delete" : (muted ? "unmute" : "mute")) : $0 }, people: result.people)
        }
    }
}

public enum ThreadChange: Sendable, Equatable {
    case hidden(String)
    case unread(String, Bool)
    case muted(String, Bool)
}

extension MessageThread {
    func with(unread: Int? = nil, muted: Bool? = nil, swipeLeft: String? = nil) -> MessageThread {
        MessageThread(id: id, kind: kind, title: title, username: username, photoUrl: photoUrl, subtitle: subtitle, providerId: providerId, mode: mode,
                      muted: muted ?? self.muted, past: past, lastMessageAt: lastMessageAt, lastMessage: lastMessage, unread: unread ?? self.unread,
                      swipeLeft: swipeLeft ?? self.swipeLeft, lastMessageMine: lastMessageMine, mentionSpans: mentionSpans, photoTiles: photoTiles, eventDates: eventDates, needsAction: needsAction, sessionId: sessionId, offeringId: offeringId,
                      sessionStartsAt: sessionStartsAt, sessionEndsAt: sessionEndsAt, sessionTimezone: sessionTimezone,
                      nextOccurrenceSessionId: nextOccurrenceSessionId, viewerBookingId: viewerBookingId, viewerRegistrationId: viewerRegistrationId,
                      pairBlocked: pairBlocked, showUsername: showUsername, people: people, pinned: pinned)
    }
}

public struct ChatContact: Decodable, Sendable, Equatable, Identifiable {
    public let label: String
    public let username: String
    public let area: String?
    public let ntrp: Double?
    public let utr: Double?
    public let roleLabel: String?
    public let target: ChatTarget
    public let junior: Bool?
    public let showUsername: Bool?
    public var id: String { username }
    public var start: StartThreadInput? { target.start }

    private enum Keys: String, CodingKey { case label, username, area, ntrp, utr, roleLabel, target, junior, showUsername }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        label = try c.decode(String.self, forKey: .label)
        username = try c.decode(String.self, forKey: .username)
        area = try c.decodeIfPresent(String.self, forKey: .area)
        ntrp = PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)
        utr = PlayerPickerModel.decodeNtrp(c, forKey: .utr)
        roleLabel = try c.decodeIfPresent(String.self, forKey: .roleLabel)
        target = try c.decode(ChatTarget.self, forKey: .target)
        junior = try c.decodeIfPresent(Bool.self, forKey: .junior)
        showUsername = try c.decodeIfPresent(Bool.self, forKey: .showUsername)
    }
}

public enum ShareContacts {
    public static func shareable(_ contacts: ChatContacts) -> [ChatContact] {
        (contacts.coaches + contacts.students).filter { $0.junior != true }
    }
}

public struct ChatContacts: Decodable, Sendable, Equatable {
    public let coaches: [ChatContact]
    public let students: [ChatContact]
    public let others: [ChatContact]
}

public enum NewMessage {
    public static let emptyText = "No connections yet."
    public static let noMatchText = "No one by that name."

    public static func entries(_ contacts: ChatContacts) -> [ChatContact] {
        var seen = Set<String>()
        return (contacts.coaches + contacts.students + contacts.others).filter { $0.start != nil && seen.insert($0.username).inserted }
    }

    public static func studentIds(_ contacts: ChatContacts) -> Set<String> {
        Set(contacts.students.compactMap { $0.target.playerId })
    }

    public static func isStudent(_ person: FoundPerson, students: Set<String>) -> Bool {
        guard let id = person.playerId else { return false }
        return students.contains(id)
    }

    public static func startInput(_ person: FoundPerson, students: Set<String>) -> StartThreadInput? {
        if let providerId = person.target.providerId { return StartThreadInput(providerId: providerId) }
        if let playerId = person.playerId, students.contains(playerId) { return StartThreadInput(playerId: playerId) }
        if let userId = person.target.userId { return StartThreadInput(userId: userId) }
        return nil
    }
}

public enum ChatPlusItem: Sendable, Equatable {
    case newMessage
    case newGroup
    case invitations
    case connectAgent

    public var label: String {
        switch self {
        case .newMessage: "New message"
        case .newGroup: AdultGroupCopy.newGroup
        case .invitations: "Invitations"
        case .connectAgent: ConnectorCopy.plusItem
        }
    }

    public var systemImage: String {
        switch self {
        case .newMessage: "message"
        case .newGroup: "person.2"
        case .invitations: "envelope"
        case .connectAgent: "sparkles"
        }
    }

    public static func items(newGroup: Bool = AdultGroupsFeature.newGroupEntry, connector: Bool = true) -> [ChatPlusItem] {
        let all: [ChatPlusItem] = (newGroup ? [.newMessage, .newGroup] : [.newMessage]) + [.invitations] + (connector ? [.connectAgent] : [])
        return all
    }
}

extension Call where Input == NoInput, Output == ChatContacts { public static var listChatContacts: Self { .init(.listChatContacts) } }
