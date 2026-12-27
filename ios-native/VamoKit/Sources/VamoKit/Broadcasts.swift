import Foundation

public struct BroadcastChild: Decodable, Sendable, Equatable {
    public let playerId: String
    public let name: String

    public init(playerId: String, name: String) { self.playerId = playerId; self.name = name }

    private enum Keys: String, CodingKey { case playerId, name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        playerId = try c.decode(String.self, forKey: .playerId)
        name = try c.decode(String.self, forKey: .name)
    }
}

public struct BroadcastRecipient: Decodable, Sendable, Equatable, Identifiable {
    public let userId: String
    public let name: String
    public let username: String?
    public let photoUrl: String?
    public let connected: Bool
    public let children: [BroadcastChild]
    public let active: Bool

    public var id: String { userId }

    public init(userId: String, name: String, username: String? = nil, photoUrl: String? = nil, connected: Bool = false, children: [BroadcastChild] = [], active: Bool = true) {
        self.userId = userId; self.name = name; self.username = username; self.photoUrl = photoUrl
        self.connected = connected; self.children = children; self.active = active
    }

    private enum Keys: String, CodingKey { case userId, name, username, photoUrl, connected, children, active }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
        username = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? nil
        photoUrl = (try? c.decodeIfPresent(String.self, forKey: .photoUrl)) ?? nil
        connected = (try? c.decodeIfPresent(Bool.self, forKey: .connected)) ?? false
        children = (try? c.decodeIfPresent([BroadcastChild].self, forKey: .children)) ?? []
        active = (try? c.decodeIfPresent(Bool.self, forKey: .active)) ?? true
    }
}

public struct BroadcastAudience: Decodable, Sendable, Equatable {
    public let total: Int
    public let recipients: [BroadcastRecipient]

    public init(total: Int, recipients: [BroadcastRecipient]) { self.total = total; self.recipients = recipients }

    private enum Keys: String, CodingKey { case total, recipients }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        total = (try? c.decodeIfPresent(Int.self, forKey: .total)) ?? 0
        recipients = (try? c.decodeIfPresent([BroadcastRecipient].self, forKey: .recipients)) ?? []
    }
}

public struct BroadcastItem: Decodable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let body: String
    public let mode: String
    public let threadId: String?
    public let createdAt: Date
    public let editedAt: Date?
    public let deleted: Bool
    public let sent: Int
    public let failed: Int
    public let gone: Int
    public let late: Int?

    public init(id: String, body: String, mode: String, threadId: String? = nil, createdAt: Date, editedAt: Date? = nil, deleted: Bool = false, sent: Int = 0, failed: Int = 0, gone: Int = 0, late: Int? = nil) {
        self.id = id; self.body = body; self.mode = mode; self.threadId = threadId; self.createdAt = createdAt
        self.editedAt = editedAt; self.deleted = deleted; self.sent = sent; self.failed = failed; self.gone = gone; self.late = late
    }

    private enum Keys: String, CodingKey { case id, body, mode, threadId, createdAt, editedAt, deleted, sent, failed, gone, late }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        body = (try? c.decodeIfPresent(String.self, forKey: .body)) ?? ""
        mode = (try? c.decodeIfPresent(String.self, forKey: .mode)) ?? "private"
        threadId = (try? c.decodeIfPresent(String.self, forKey: .threadId)) ?? nil
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        editedAt = (try? c.decodeIfPresent(Date.self, forKey: .editedAt)) ?? nil
        deleted = (try? c.decodeIfPresent(Bool.self, forKey: .deleted)) ?? false
        sent = (try? c.decodeIfPresent(Int.self, forKey: .sent)) ?? 0
        failed = (try? c.decodeIfPresent(Int.self, forKey: .failed)) ?? 0
        gone = (try? c.decodeIfPresent(Int.self, forKey: .gone)) ?? 0
        late = (try? c.decodeIfPresent(Int.self, forKey: .late)) ?? nil
    }
}

public struct BroadcastList: Decodable, Sendable, Equatable {
    public let items: [BroadcastItem]
    public let nextCursor: String?

    public init(items: [BroadcastItem], nextCursor: String? = nil) { self.items = items; self.nextCursor = nextCursor }

    private enum Keys: String, CodingKey { case items, nextCursor }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        items = (try? c.decodeIfPresent([BroadcastItem].self, forKey: .items)) ?? []
        nextCursor = (try? c.decodeIfPresent(String.self, forKey: .nextCursor)) ?? nil
    }
}

public struct BroadcastDelivery: Decodable, Sendable, Equatable, Identifiable {
    public let threadId: String?
    public let messageId: String?
    public let userId: String
    public let name: String
    public let state: String
    public let current: Bool
    public let reachable: Bool?

    public var id: String { userId }

    public init(threadId: String? = nil, messageId: String? = nil, userId: String, name: String, state: String, current: Bool, reachable: Bool? = nil) {
        self.threadId = threadId; self.messageId = messageId; self.userId = userId
        self.name = name; self.state = state; self.current = current; self.reachable = reachable
    }

    private enum Keys: String, CodingKey { case threadId, messageId, userId, name, state, current, reachable }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        threadId = (try? c.decodeIfPresent(String.self, forKey: .threadId)) ?? nil
        messageId = (try? c.decodeIfPresent(String.self, forKey: .messageId)) ?? nil
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? "sent"
        current = (try? c.decodeIfPresent(Bool.self, forKey: .current)) ?? true
        reachable = (try? c.decodeIfPresent(Bool.self, forKey: .reachable)) ?? nil
    }
}

public struct BroadcastDetail: Decodable, Sendable, Equatable {
    public let id: String
    public let body: String
    public let mode: String
    public let threadId: String?
    public let createdAt: Date
    public let editedAt: Date?
    public let deleted: Bool
    public let deliveries: [BroadcastDelivery]

    public init(id: String, body: String, mode: String, threadId: String? = nil, createdAt: Date, editedAt: Date? = nil, deleted: Bool = false, deliveries: [BroadcastDelivery] = []) {
        self.id = id; self.body = body; self.mode = mode; self.threadId = threadId; self.createdAt = createdAt
        self.editedAt = editedAt; self.deleted = deleted; self.deliveries = deliveries
    }

    private enum Keys: String, CodingKey { case id, body, mode, threadId, createdAt, editedAt, deleted, deliveries }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        body = (try? c.decodeIfPresent(String.self, forKey: .body)) ?? ""
        mode = (try? c.decodeIfPresent(String.self, forKey: .mode)) ?? "private"
        threadId = (try? c.decodeIfPresent(String.self, forKey: .threadId)) ?? nil
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        editedAt = (try? c.decodeIfPresent(Date.self, forKey: .editedAt)) ?? nil
        deleted = (try? c.decodeIfPresent(Bool.self, forKey: .deleted)) ?? false
        deliveries = (try? c.decodeIfPresent([BroadcastDelivery].self, forKey: .deliveries)) ?? []
    }
}

public struct BroadcastPerson: Decodable, Sendable, Equatable {
    public let userId: String
    public let name: String

    public init(userId: String, name: String) { self.userId = userId; self.name = name }

    private enum Keys: String, CodingKey { case userId, name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
    }
}

public struct BroadcastCreated: Decodable, Sendable, Equatable {
    public let broadcastId: String
    public let mode: String
    public let threadId: String?
    public let sent: Int
    public let failed: [BroadcastPerson]
    public let gone: [BroadcastPerson]

    public init(broadcastId: String, mode: String, threadId: String? = nil, sent: Int, failed: [BroadcastPerson] = [], gone: [BroadcastPerson] = []) {
        self.broadcastId = broadcastId; self.mode = mode; self.threadId = threadId
        self.sent = sent; self.failed = failed; self.gone = gone
    }

    private enum Keys: String, CodingKey { case broadcastId, mode, threadId, sent, failed, gone }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        broadcastId = try c.decode(String.self, forKey: .broadcastId)
        mode = (try? c.decodeIfPresent(String.self, forKey: .mode)) ?? "private"
        threadId = (try? c.decodeIfPresent(String.self, forKey: .threadId)) ?? nil
        sent = (try? c.decodeIfPresent(Int.self, forKey: .sent)) ?? 0
        failed = (try? c.decodeIfPresent([BroadcastPerson].self, forKey: .failed)) ?? []
        gone = (try? c.decodeIfPresent([BroadcastPerson].self, forKey: .gone)) ?? []
    }
}

public struct BroadcastChangedDelivery: Decodable, Sendable, Equatable {
    public let userId: String
    public let name: String
    public let updated: Bool
    public let current: Bool

    public init(userId: String, name: String, updated: Bool, current: Bool) {
        self.userId = userId; self.name = name; self.updated = updated; self.current = current
    }

    private enum Keys: String, CodingKey { case userId, name, updated, current }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
        updated = (try? c.decodeIfPresent(Bool.self, forKey: .updated)) ?? false
        current = (try? c.decodeIfPresent(Bool.self, forKey: .current)) ?? true
    }
}

public struct BroadcastChanged: Decodable, Sendable, Equatable {
    public let broadcastId: String
    public let body: String?
    public let changed: Int
    public let total: Int
    public let deliveries: [BroadcastChangedDelivery]

    public init(broadcastId: String, body: String? = nil, changed: Int, total: Int, deliveries: [BroadcastChangedDelivery] = []) {
        self.broadcastId = broadcastId; self.body = body; self.changed = changed; self.total = total; self.deliveries = deliveries
    }

    private enum Keys: String, CodingKey { case broadcastId, body, changed, total, deliveries }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        broadcastId = try c.decode(String.self, forKey: .broadcastId)
        body = (try? c.decodeIfPresent(String.self, forKey: .body)) ?? nil
        changed = (try? c.decodeIfPresent(Int.self, forKey: .changed)) ?? 0
        total = (try? c.decodeIfPresent(Int.self, forKey: .total)) ?? 0
        deliveries = (try? c.decodeIfPresent([BroadcastChangedDelivery].self, forKey: .deliveries)) ?? []
    }
}

public struct BroadcastRetried: Decodable, Sendable, Equatable {
    public let sent: Int
    public let failed: [BroadcastPerson]
    public let gone: [BroadcastPerson]

    public init(sent: Int, failed: [BroadcastPerson] = [], gone: [BroadcastPerson] = []) {
        self.sent = sent; self.failed = failed; self.gone = gone
    }

    private enum Keys: String, CodingKey { case sent, failed, gone }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        sent = (try? c.decodeIfPresent(Int.self, forKey: .sent)) ?? 0
        failed = (try? c.decodeIfPresent([BroadcastPerson].self, forKey: .failed)) ?? []
        gone = (try? c.decodeIfPresent([BroadcastPerson].self, forKey: .gone)) ?? []
    }
}

public struct BroadcastListInput: Encodable, Sendable, Equatable {
    public let limit: Int?
    public let cursor: String?
    public init(limit: Int? = nil, cursor: String? = nil) { self.limit = limit; self.cursor = cursor }
}

public struct BroadcastIdInput: Encodable, Sendable, Equatable {
    public let broadcastId: String
    public init(broadcastId: String) { self.broadcastId = broadcastId }
}

public struct NewBroadcastInput: Encodable, Sendable, Equatable {
    public let body: String
    public let mode: String
    public let name: String?
    public let excludedUserIds: [String]
    public let includedUserIds: [String]
    public init(body: String, mode: String, name: String? = nil, excludedUserIds: [String] = [], includedUserIds: [String] = []) {
        self.body = body; self.mode = mode; self.name = name
        self.excludedUserIds = excludedUserIds; self.includedUserIds = includedUserIds
    }
}

public struct EditBroadcastInput: Encodable, Sendable, Equatable {
    public let broadcastId: String
    public let body: String
    public init(broadcastId: String, body: String) { self.broadcastId = broadcastId; self.body = body }
}

extension Call where Input == BroadcastListInput, Output == BroadcastList { public static var listBroadcasts: Self { .init(.listBroadcasts) } }
extension Call where Input == NewBroadcastInput, Output == BroadcastCreated { public static var createBroadcast: Self { .init(.createBroadcast) } }
extension Call where Input == NoInput, Output == BroadcastAudience { public static var broadcastAudience: Self { .init(.broadcastAudience) } }
extension Call where Input == BroadcastIdInput, Output == BroadcastChanged { public static var deleteBroadcast: Self { .init(.deleteBroadcast) } }
extension Call where Input == BroadcastIdInput, Output == BroadcastDetail { public static var getBroadcast: Self { .init(.getBroadcast) } }
extension Call where Input == EditBroadcastInput, Output == BroadcastChanged { public static var editBroadcast: Self { .init(.editBroadcast) } }
extension Call where Input == BroadcastIdInput, Output == BroadcastRetried { public static var retryBroadcast: Self { .init(.retryBroadcast) } }

public struct PersonRole: Decodable, Sendable, Equatable {
    public let role: String?

    public init(role: String? = nil) { self.role = role }

    private enum Keys: String, CodingKey { case role }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        role = (try? c.decodeIfPresent(String.self, forKey: .role)) ?? nil
    }
}

extension Call where Input == PlayerProfileInput, Output == PersonRole { public static var getPersonRole: Self { .init(.getPerson) } }

public struct AllStudentsPin: Sendable, Equatable {
    public let total: Int
    public let lastBody: String?
    public let lastDeleted: Bool
    public let players: Bool

    public init(total: Int, lastBody: String? = nil, lastDeleted: Bool = false, players: Bool = false) {
        self.total = total; self.lastBody = lastBody; self.lastDeleted = lastDeleted; self.players = players
    }
}

public enum Broadcasts {
    public static func title(players: Bool) -> String { players ? "All players" : "All students" }

    public static func word(players: Bool) -> String { players ? "players" : "students" }

    public static func joinNames(_ names: [String]) -> String {
        if names.count <= 2 { return names.joined(separator: " and ") }
        return names.dropLast().joined(separator: ", ") + " and " + (names.last ?? "")
    }

    public static func childrenLine(_ children: [BroadcastChild]) -> String? {
        if children.isEmpty { return nil }
        return joinNames(children.map(\.name))
    }

    public static func firstName(_ name: String) -> String {
        String(name.split(separator: " ").first ?? Substring(name))
    }

    public static func bar(selected: [BroadcastRecipient], max: Int, word: String) -> String {
        if selected.count == 1 { return "Message to \(firstName(selected[0].name))" }
        if selected.count == max { return "Broadcast to all \(max) \(word)" }
        return "Broadcast to \(selected.count) of \(max) \(word)"
    }

    public static func recipientsCount(selected: Int, max: Int) -> String { "\(selected) of \(max)" }

    public static func sentLine(sent: Int, failed: Int) -> String {
        if failed == 0 { return "sent to \(sent)" }
        return "sent to \(sent) of \(sent + failed)"
    }

    public static func notSentLine(_ names: [String]) -> String? {
        if names.isEmpty { return nil }
        return "Not sent: \(joinNames(names))"
    }

    public static func changedLine(changed: Int, total: Int, singleName: String?) -> String {
        if changed == 1, let singleName { return "Changed for \(firstName(singleName))." }
        if changed == total { return "Changed for all \(total) \(total == 1 ? "person" : "people")." }
        return "Changed for \(changed) of \(total) \(total == 1 ? "person" : "people")."
    }

    public static func sentToast(sent: Int, groupName: String?) -> String {
        if let groupName { return "Sent to \(sent) \(sent == 1 ? "person" : "people") in \(groupName)." }
        return "Sent to \(sent) \(sent == 1 ? "person" : "people")."
    }

    public static func sentPartialToast(ok: Int, total: Int) -> String {
        "Sent to \(ok) of \(total) \(total == 1 ? "person" : "people"). \(total - ok) not sent."
    }

    public static func groupSendCopy(outFirstNames: [String], total: Int) -> (sub: String, possible: Bool) {
        if outFirstNames.isEmpty { return ("Everyone sees the replies.", true) }
        if outFirstNames.count >= total {
            return ("A group isn’t possible: you’re not connected with \(total == 2 ? "either of them" : "any of them").", false)
        }
        return ("Everyone sees the replies. Not possible for \(joinNames(outFirstNames)): you aren’t connected.", true)
    }

    public static func groupSplit(_ to: [BroadcastRecipient]) -> (connected: [BroadcastRecipient], out: [BroadcastRecipient]) {
        (to.filter(\.connected), to.filter { !$0.connected })
    }

    public static func groupIntro(outNames: [String]) -> String {
        if outNames.isEmpty { return "Everyone sees the replies." }
        return "Everyone sees the replies. Not in it: \(joinNames(outNames)), because you’re not connected."
    }

    public static func splitAudience(_ recipients: [BroadcastRecipient]) -> (active: [BroadcastRecipient], former: [BroadcastRecipient]) {
        (recipients.filter(\.active), recipients.filter { !$0.active })
    }

    public static func sendSets(selected: Set<String>, recipients: [BroadcastRecipient]) -> (excludedUserIds: [String], includedUserIds: [String]) {
        var excluded: [String] = []
        var included: [String] = []
        for person in recipients {
            if person.active, !selected.contains(person.userId) { excluded.append(person.userId) }
            if !person.active, selected.contains(person.userId) { included.append(person.userId) }
        }
        return (excluded, included)
    }

    public static func pin(audience: BroadcastAudience?, last: BroadcastItem?, players: Bool) -> AllStudentsPin? {
        guard let audience, audience.total > 0 else { return nil }
        return AllStudentsPin(total: audience.total, lastBody: last?.body, lastDeleted: last?.deleted ?? false, players: players)
    }

    public static func pinPreview(_ pin: AllStudentsPin) -> String {
        if let lastBody = pin.lastBody {
            if pin.lastDeleted { return "Message deleted" }
            return "You: \(lastBody)"
        }
        return "Broadcast to all \(pin.total) \(word(players: pin.players))"
    }

    public static func rowPreview(last: BroadcastItem?, total: Int, word: String) -> String {
        if let last {
            if last.deleted { return "Message deleted" }
            return "You: \(last.body)"
        }
        return "Broadcast to all \(total) \(word)"
    }

    public static func deliverySubtitle(current: Bool, deleted: Bool, state: String) -> String? {
        if deleted, !current { return "Not deleted" }
        if !current { return "Earlier text" }
        return nil
    }

    public static func lateLine(item: BroadcastItem) -> String? {
        guard let late = item.late, late > 0, item.editedAt != nil || item.deleted else { return nil }
        let updated = item.sent - late
        return item.deleted ? "deleted for \(updated) of \(item.sent)" : "edited for \(updated) of \(item.sent)"
    }

    public static func unreached(_ deliveries: [BroadcastDelivery]) -> [String] {
        deliveries.filter { $0.state == "sent" && $0.reachable == false }.map { firstName($0.name) }
    }

    public static func deleteLine(total: Int, singleName: String?, unreachedFirstNames: [String]) -> String {
        if unreachedFirstNames.isEmpty {
            if total == 1, let singleName { return "It’s deleted for \(singleName)." }
            return "It’s deleted for all \(total) people."
        }
        let done = total - unreachedFirstNames.count
        let who = joinNames(unreachedFirstNames)
        let keep = unreachedFirstNames.count == 1 ? "so that chat keeps it." : "so those chats keep it."
        return "It’s deleted for \(done) of \(total) \(total == 1 ? "person" : "people"). You can’t write to \(who) any more, \(keep)"
    }

    public static func deleteAskLine(item: BroadcastItem, deliveries: [BroadcastDelivery]) -> String {
        let sent = deliveries.filter { $0.state == "sent" }
        let stale = sent.filter { !$0.current }
        if item.deleted, !stale.isEmpty {
            let done = sent.count - stale.count
            return "You deleted it for \(done) of \(sent.count) \(sent.count == 1 ? "person" : "people"). This deletes it for \(joinNames(stale.map { firstName($0.name) })), too."
        }
        return deleteLine(total: deliveries.count, singleName: deliveries.first?.name, unreachedFirstNames: unreached(deliveries))
    }
}

public enum BroadcastsCopy {
    public static let recipients = "Recipients"
    public static let noBroadcasts = "No broadcasts yet"
    public static let composerHint = "Message everyone"
    public static let send = "Send"
    public static let cancel = "Cancel"
    public static let close = "Close"
    public static let edit = "Edit"
    public static let copy = "Copy"
    public static let delete = "Delete"
    public static let save = "Save"
    public static let tryAgain = "Try again"
    public static let notSent = "Not sent."
    public static let deleted = "Message deleted"
    public static let deletedToast = "Message deleted."
    public static let askTitle = "How do you want to send it?"
    public static let privateChats = "Private chats"
    public static let privateSub = "Only you see the replies."
    public static let newGroup = "New group"
    public static let groupName = "Group name"
    public static let nameLabel = "Name"
    public static let createGroupAndSend = "Create group and send"
    public static let deleteTitle = "Delete this message?"
    public static let formerTitle = "Former"
    public static let sentSection = "Sent"
    public static let notSentSection = "Not sent"
    public static let goneSection = "Can’t get it any more"
    public static let writeFirst = "Write a message first."
    public static let pickSomeone = "Pick at least one person."
    public static let addGroupName = "Add a group name."
    public static let wentWrong = "Something went wrong."

    public static func soloTitle(_ name: String) -> String { "Send to \(Broadcasts.firstName(name))?" }
    public static func editTitle(count: Int, name: String) -> String {
        count == 1 ? "Edit for \(name)?" : "Edit for all \(count) people?"
    }
    public static func deleteMessage(count: Int, name: String) -> String {
        count == 1 ? "It’s deleted for \(name)." : "It’s deleted for all \(count) people."
    }
    public static func sentFrom(_ title: String) -> String { "You sent it from \(title)." }
    public static func groupSent(_ name: String) -> String { "sent to the group \(name) ›" }
    public static func formerWord(_ word: String) -> String { "Former \(word)" }
}
