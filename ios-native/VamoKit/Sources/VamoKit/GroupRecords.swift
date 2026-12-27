import Foundation

public struct GroupRecordAuthor: Decodable, Sendable, Equatable {
    public let label: String
    public let photoUrl: String?
    public let coach: Bool
    public let shownAs: String

    public var face: ChatProfileTap.Face { GroupFace.make(label: label, photoUrl: photoUrl, shownAs: shownAs) }
}

public enum GroupFace {
    public static func make(label: String, photoUrl: String?, shownAs: String) -> ChatProfileTap.Face {
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard shownAs == "real", let url = photoUrl, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .generated(name: name) }
        return .photo(name: name, url: url)
    }
}

public struct GroupJump: Decodable, Sendable, Equatable {
    public let messageId: String
}

public struct PinRecord: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let label: String
    public let text: String
    public let sentAt: Date
    public let author: GroupRecordAuthor
    public let jump: GroupJump?
    public let mentionSpans: [MentionSpan]?

    public var displayText: AttributedString { MentionText.attributed(body: text, spans: mentionSpans) }
    public var displayString: String { MentionText.plain(body: text, spans: mentionSpans) }

    public init(id: String, kind: String, label: String, text: String, sentAt: Date, author: GroupRecordAuthor, jump: GroupJump?, mentionSpans: [MentionSpan]? = nil) {
        self.id = id; self.kind = kind; self.label = label; self.text = text; self.sentAt = sentAt; self.author = author; self.jump = jump
        self.mentionSpans = kind == "message" ? MentionText.validated(mentionSpans, in: text) : nil
    }

    private enum Keys: String, CodingKey { case id, kind, label, text, sentAt, author, jump, mentionSpans }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        let text = try c.decode(String.self, forKey: .text)
        self.init(id: try c.decode(String.self, forKey: .id), kind: kind, label: try c.decode(String.self, forKey: .label), text: text,
                  sentAt: try c.decode(Date.self, forKey: .sentAt), author: try c.decode(GroupRecordAuthor.self, forKey: .author),
                  jump: try c.decodeIfPresent(GroupJump.self, forKey: .jump),
                  mentionSpans: (try? c.decodeIfPresent([MentionSpan].self, forKey: .mentionSpans)) ?? nil)
    }
}

public struct AnnouncementRecord: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let label: String
    public let text: String
    public let sentAt: Date
    public let author: GroupRecordAuthor
    public let pinned: Bool
    public let jump: GroupJump?
}

public struct GroupRecordPage<Item: Decodable & Sendable & Equatable & Identifiable>: Decodable, Sendable, Equatable {
    public let items: [Item]
    public let next: String?

    public init(items: [Item], next: String?) {
        self.items = items
        self.next = next
    }

    private enum Keys: String, CodingKey { case items, next, nextCursor }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        items = try c.decode([Item].self, forKey: .items)
        next = try c.decodeIfPresent(String.self, forKey: .nextCursor) ?? c.decodeIfPresent(String.self, forKey: .next)
    }

    public func appending(_ page: GroupRecordPage<Item>) -> GroupRecordPage<Item> {
        var seen = Set(items.map(\.id))
        var merged = items
        for item in page.items where seen.insert(item.id).inserted { merged.append(item) }
        return GroupRecordPage(items: merged, next: page.next)
    }
}

public struct GroupDetailsPlace: Decodable, Sendable, Equatable {
    public let name: String
    public let note: String?
}

public struct GroupDetailsMember: Decodable, Sendable, Equatable {
    public let label: String
    public let photoUrl: String?
    public let me: Bool
    public let coach: Bool
    public let shownAs: String
    public let profile: ChatProfileTarget?
    public let tap: MemberTap?
    public let parentOf: [MessageParent]?

    public init(label: String, photoUrl: String? = nil, me: Bool = false, coach: Bool = false, shownAs: String = "real", profile: ChatProfileTarget? = nil, tap: MemberTap? = nil, parentOf: [MessageParent]? = nil) {
        self.label = label
        self.photoUrl = photoUrl
        self.me = me
        self.coach = coach
        self.shownAs = shownAs
        self.profile = profile
        self.tap = tap
        self.parentOf = parentOf
    }

    private enum Keys: String, CodingKey { case label, photoUrl, me, coach, shownAs, profile, tap, parentOf }

    private struct Target: Decodable {
        let type: String?
        let slug: String?
        let playerId: String?
        let userId: String?
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        label = try c.decode(String.self, forKey: .label)
        photoUrl = (try? c.decodeIfPresent(String.self, forKey: .photoUrl)) ?? nil
        me = (try? c.decodeIfPresent(Bool.self, forKey: .me)) ?? false
        coach = (try? c.decodeIfPresent(Bool.self, forKey: .coach)) ?? false
        shownAs = (try? c.decodeIfPresent(String.self, forKey: .shownAs)) ?? ""
        let target = (try? c.decodeIfPresent(Target.self, forKey: .profile)) ?? nil
        switch (target?.type, target?.slug, target?.playerId, target?.userId) {
        case ("provider", let slug?, _, _): profile = .provider(slug: slug)
        case ("person", _, let playerId?, _): profile = .person(playerId: playerId)
        case ("account", _, _, let userId?): profile = userId.isEmpty ? nil : .account(userId: userId)
        default: profile = nil
        }
        tap = (try? c.decodeIfPresent(MemberTap.self, forKey: .tap)) ?? nil
        parentOf = (try? c.decodeIfPresent([MessageParent].self, forKey: .parentOf)) ?? nil
    }

    public var face: ChatProfileTap.Face { GroupFace.make(label: label, photoUrl: photoUrl, shownAs: shownAs) }
}

public struct MemberTap: Decodable, Sendable, Equatable {
    public let kind: String?
    public let slug: String?
    public let playerId: String?
    public let userId: String?

    public init(kind: String? = nil, slug: String? = nil, playerId: String? = nil, userId: String? = nil) {
        self.kind = kind
        self.slug = slug
        self.playerId = playerId
        self.userId = userId
    }
}

public struct GroupDetailsCan: Decodable, Sendable, Equatable {
    public let edit: Bool
    public let announce: Bool
    public let pin: Bool
}

public struct GroupDetails: Decodable, Sendable, Equatable {
    public let threadId: String
    public let kind: String
    public let title: String
    public let ended: Bool
    public let time: String?
    public let place: GroupDetailsPlace?
    public let description: String?
    public let plan: String?
    public let pins: GroupRecordPage<PinRecord>
    public let announcements: GroupRecordPage<AnnouncementRecord>
    public let members: [GroupDetailsMember]
    public let memberCount: Int
    public let membersTruncated: Bool
    public let juniors: Bool?
    public let familyCount: Int?
    public let can: GroupDetailsCan
}

public struct PinChange: Decodable, Sendable, Equatable {
    public let unchanged: Bool
    public let pinId: String?
    public let announcementId: String?
    public let messageId: String?
    public let pins: GroupRecordPage<PinRecord>

    public init(unchanged: Bool, pinId: String?, announcementId: String?, messageId: String?, pins: GroupRecordPage<PinRecord>) {
        self.unchanged = unchanged
        self.pinId = pinId
        self.announcementId = announcementId
        self.messageId = messageId
        self.pins = pins
    }
}

public struct AnchoredWindow: Decodable, Sendable, Equatable {
    public let anchorId: String
    public let messages: [ChatMessage]
    public let hasOlder: Bool
    public let hasNewer: Bool

    public var anchorIndex: Int? { messages.firstIndex { $0.id == anchorId } }
}

public struct AnnounceInput: Encodable, Sendable {
    public let threadId: String
    public let body: String
    public init(threadId: String, body: String) { self.threadId = threadId; self.body = body }
}

public struct PinInput: Encodable, Sendable {
    public let threadId: String
    public let messageId: String
    public init(threadId: String, messageId: String) { self.threadId = threadId; self.messageId = messageId }
}

public struct UnpinInput: Encodable, Sendable {
    public let threadId: String
    public let pinId: String
    public init(threadId: String, pinId: String) { self.threadId = threadId; self.pinId = pinId }
}

public struct GroupPinsInput: Encodable, Sendable {
    public let threadId: String
    public let which = "pins"
    public let after: String?
    public let limit: Int?
    public init(threadId: String, after: String? = nil, limit: Int? = nil) { self.threadId = threadId; self.after = after; self.limit = limit }
}

public struct GroupAnnouncementsInput: Encodable, Sendable {
    public let threadId: String
    public let which = "announcements"
    public let after: String?
    public let limit: Int?
    public init(threadId: String, after: String? = nil, limit: Int? = nil) { self.threadId = threadId; self.after = after; self.limit = limit }
}

public struct ReadAroundInput: Encodable, Sendable {
    public let threadId: String
    public let messageId: String
    public let before: Int?
    public let after: Int?
    public init(threadId: String, messageId: String, before: Int? = nil, after: Int? = nil) {
        self.threadId = threadId; self.messageId = messageId; self.before = before; self.after = after
    }
}

extension Call where Input == ThreadIdInput, Output == GroupDetails { public static var getThreadDetails: Self { .init(.getThreadDetails) } }
extension Call where Input == AnnounceInput, Output == PinChange { public static var announce: Self { .init(.announce) } }
extension Call where Input == PinInput, Output == PinChange { public static var pinMessage: Self { .init(.pinMessage) } }
extension Call where Input == UnpinInput, Output == PinChange { public static var unpinMessage: Self { .init(.unpinMessage) } }
extension Call where Input == GroupPinsInput, Output == GroupRecordPage<PinRecord> { public static var listThreadRecords: Self { .init(.listThreadRecords) } }
extension Call where Input == GroupAnnouncementsInput, Output == GroupRecordPage<AnnouncementRecord> { public static var listThreadRecords: Self { .init(.listThreadRecords) } }
extension Call where Input == ReadAroundInput, Output == AnchoredWindow { public static var listMessagesAround: Self { .init(.listMessagesAround) } }

public enum GroupAnnounceCopy {
    public static let helper = "Posts and pins the announcement in Chat."
    public static let scope = "Goes to everyone booked and stays pinned in the group chat."
    public static let success = "Announced and pinned."
}

public enum GroupDetailsCopy {
    public static let details = "Details"
    public static let eventDetails = "Event details"
    public static let lessonDetails = "Lesson details"
    public static func detailsTitle(kind: String) -> String {
        switch kind {
        case "event": eventDetails
        default: details
        }
    }
    public static let time = "Time"
    public static let place = "Place"
    public static let plan = "Plan"
    public static let description = "Description"
    public static let noDescription = "No description"
    public static let announcements = "Announcements"
    public static let noAnnouncements = "No announcements yet."
    public static let announce = "Announce"
    public static let announcementPlaceholder = "Announcement"
    public static let messageLabel = "Message"
    public static let writeFirst = "Write an announcement first."
    public static let pinnedMessage = "Pinned message"
    public static let backToChat = "Back to chat"
    public static let pin = "Pin"
    public static let unpin = "Unpin"
    public static let pinned = "Pinned."
    public static let unpinned = "Unpinned."
    public static let pinnedMark = "📌 Pinned"
    public static let pinIcon = "📌"
    public static let announcementLabel = "Announcement"
    public static let you = "You"
    public static let coach = "Coach"
    public static let membersPlain = "Members"

    public static func members(_ count: Int) -> String { "Members · \(count)" }

    public static func membersPlayers(count: Int, coach: String) -> String { "\(count) \(count == 1 ? "player" : "players") + \(coach)" }

    public static func membersFamilies(count: Int, coach: String) -> String { "\(count) \(count == 1 ? "family" : "families") + \(coach)" }

    public static func membersShowing(shown: Int, total: Int) -> String { "Showing \(shown) of \(total) members." }

    public static func membersShowingFirst(_ shown: Int) -> String { "Showing the first \(shown) members." }

    public static let nextPinLabel = "Next pin"

    public static let prevPinLabel = "Previous pin"

    public static func pinCounter(index: Int, count: Int) -> String { "Pin \(index + 1) of \(count)" }

    public static func pinPosition(index: Int, count: Int) -> String { "\(index + 1) of \(count)" }

    public static func announcementLine(when: String, pinned: Bool) -> String { pinned ? "\(when) · \(pinnedMark)" : when }
}

public struct PinBarState: Sendable, Equatable {
    public let pin: PinRecord
    public let more: Bool
}

public enum GroupMembers {
    public static func total(_ details: GroupDetails) -> Int? {
        let hosts = details.members.filter(\.coach).count
        if details.membersTruncated && hosts == details.members.count { return nil }
        return details.memberCount + hosts
    }

    public static func heading(_ details: GroupDetails) -> String {
        if (details.kind == "offering" || details.kind == "event"), total(details) != nil,
           let coach = details.members.first(where: \.coach) {
            let name = Broadcasts.firstName(coach.label)
            if details.juniors == true, let families = details.familyCount {
                return GroupDetailsCopy.membersFamilies(count: families, coach: name)
            }
            return GroupDetailsCopy.membersPlayers(count: details.memberCount, coach: name)
        }
        return total(details).map(GroupDetailsCopy.members) ?? GroupDetailsCopy.membersPlain
    }

    public static func rowTitle(_ member: GroupDetailsMember) -> String {
        let name = member.label.trimmingCharacters(in: .whitespacesAndNewlines)
        if member.me { return "\(name) · \(GroupDetailsCopy.you)" }
        if member.coach { return "\(name) · \(GroupDetailsCopy.coach)" }
        return name
    }

    public static func footer(_ details: GroupDetails) -> String? {
        guard details.membersTruncated else { return nil }
        guard let total = total(details) else { return GroupDetailsCopy.membersShowingFirst(details.members.count) }
        return GroupDetailsCopy.membersShowing(shown: details.members.count, total: total)
    }
}

public enum GroupRecords {
    public static func canAnnounce(_ details: GroupDetails) -> Bool { details.can.announce }

    public static func pin(withId id: String, in page: GroupRecordPage<PinRecord>) -> PinRecord? { page.items.first { $0.id == id } }

    public static func canPin(_ details: GroupDetails) -> Bool { details.can.pin }

    public static func jumpTarget(_ jump: GroupJump?) -> String? {
        guard let id = jump?.messageId, !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return id
    }

    public static func pinBar(_ pins: GroupRecordPage<PinRecord>) -> PinBarState? {
        guard let first = pins.items.first else { return nil }
        return PinBarState(pin: first, more: pins.items.count > 1 || pins.next != nil)
    }

    public static func pinnable(kind: String?, body: String) -> Bool {
        (kind == nil || kind == "text") && !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    public static func pinId(for messageId: String, in pins: GroupRecordPage<PinRecord>) -> String? {
        pins.items.first { $0.jump?.messageId == messageId }?.id
    }

    public static func nextIndex(after index: Int, count: Int) -> Int { count <= 0 ? 0 : (index + 1) % count }

    public static func clampedIndex(_ index: Int, count: Int) -> Int { count <= 0 ? 0 : min(max(index, 0), count - 1) }

    public static func outcomeUnknown(_ error: APIError) -> Bool { error.mayHaveCommitted }

    public static func announceBody(_ draft: String) -> String? {
        let body = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        return body.isEmpty || body.count > 4000 ? nil : body
    }
}
