import Foundation

public enum ChatFilter: String, Sendable, CaseIterable, Equatable {
    case all
    case groups
    case requests
}

public struct ChatSections: Sendable, Equatable {
    public let live: [MessageThread]
    public let past: [MessageThread]
    public var isEmpty: Bool { live.isEmpty && past.isEmpty }
}

public enum ChatSwipe: Sendable, Equatable {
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
    public static let groupKinds: Set<String> = ["offering", "event", "group"]
    public static let oneToOneKinds: Set<String> = ["direct", "pair"]

    public static func isGroup(_ kind: String) -> Bool { groupKinds.contains(kind) }
    public static func isKnownKind(_ kind: String) -> Bool { groupKinds.contains(kind) || oneToOneKinds.contains(kind) }

    public static func filters(requestCount: Int) -> [(filter: ChatFilter, label: String)] {
        var chips: [(ChatFilter, String)] = [(.all, "All"), (.groups, "Groups")]
        if requestCount > 0 { chips.append((.requests, "Requests (\(requestCount))")) }
        return chips
    }

    public static func sections(_ threads: [MessageThread], filter: ChatFilter) -> ChatSections {
        let shown: [MessageThread]
        switch filter {
        case .all: shown = threads
        case .groups: shown = threads.filter { isGroup($0.kind) }
        case .requests: shown = []
        }
        return ChatSections(live: shown.filter { !$0.past }, past: shown.filter(\.past))
    }

    public static func subtitle(_ thread: MessageThread) -> String {
        guard isKnownKind(thread.kind) else { return "" }
        if isGroup(thread.kind) { return thread.subtitle ?? "" }
        return thread.lastMessage ?? "No messages yet"
    }

    public static func rightSwipe(_ thread: MessageThread) -> ChatSwipe? {
        guard isKnownKind(thread.kind) else { return nil }
        return thread.unread > 0 ? .read : .unread
    }

    public static func leftSwipe(_ thread: MessageThread) -> ChatSwipe? {
        guard isKnownKind(thread.kind) else { return nil }
        let action: ChatSwipe?
        switch thread.swipeLeft {
        case "delete": action = .delete
        case "mute": action = .mute
        case "unmute": action = .unmute
        default: action = nil
        }
        if action == .delete || action == .none { return action }
        return isGroup(thread.kind) ? action : nil
    }

    public static func firstName(_ title: String) -> String { title.split(separator: " ").first.map(String.init) ?? title }

    public static func deleteTitle(_ thread: MessageThread) -> String {
        isGroup(thread.kind) ? "Delete \(thread.title)?" : "Delete your chat with \(firstName(thread.title))?"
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

public struct ChatSearchInput: Encodable, Sendable {
    public let q: String
    public init(q: String) { self.q = q }
}

public struct FoundPerson: Decodable, Sendable, Equatable, Identifiable {
    public struct Target: Decodable, Sendable, Equatable {
        public let providerId: String?
        public let playerId: String?
        public let userId: String?
    }
    public let name: String
    public let username: String
    public let playerId: String?
    public let target: Target
    public var id: String { username }

    public var start: StartThreadInput? {
        if let providerId = target.providerId { return StartThreadInput(providerId: providerId) }
        if let playerId = target.playerId { return StartThreadInput(playerId: playerId) }
        return nil
    }
}

public struct ChatSearchResult: Decodable, Sendable, Equatable {
    public let threads: [MessageThread]
    public let people: [FoundPerson]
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
    public let incoming: [Incoming]
    public let outgoing: [Outgoing]
}

extension Command where Input == ChatSearchInput, Output == ChatSearchResult { public static var messagesSearch: Self { .init("messages.search") } }
extension Command where Input == ThreadUnreadInput, Output == ThreadUnreadResult { public static var messagesMarkUnread: Self { .init("messages.markUnread") } }
extension Command where Input == ThreadMuteInput, Output == ThreadMuteResult { public static var messagesMute: Self { .init("messages.mute") } }
extension Command where Input == ThreadHideInput, Output == ThreadHideResult { public static var messagesHide: Self { .init("messages.hide") } }
extension Command where Input == NoInput, Output == ConnectionRequests { public static var connectionsRequests: Self { .init("connections.requests") } }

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
            ChatSearchResult(threads: result.threads.map { $0.id == id ? $0.with(muted: muted, swipeLeft: muted ? "unmute" : "mute") : $0 }, people: result.people)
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
                      swipeLeft: swipeLeft ?? self.swipeLeft)
    }
}
