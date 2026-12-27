import Foundation

public struct ClassChatPlayer: Decodable, Sendable, Equatable {
    public let playerId: String
    public let name: String

    public init(playerId: String, name: String) { self.playerId = playerId; self.name = name }

    private enum Keys: String, CodingKey { case playerId, name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        playerId = (try? c.decodeIfPresent(String.self, forKey: .playerId)) ?? ""
        name = try c.decode(String.self, forKey: .name)
    }
}

public struct ClassChatMember: Decodable, Sendable, Equatable, Identifiable {
    public let ref: String?
    public let label: String
    public let username: String?
    public let photoUrl: String?
    public let me: Bool
    public let coach: Bool
    public let players: [ClassChatPlayer]

    public var id: String { ref ?? label }

    public init(ref: String? = nil, label: String, username: String? = nil, photoUrl: String? = nil, me: Bool = false, coach: Bool = false, players: [ClassChatPlayer] = []) {
        self.ref = ref; self.label = label; self.username = username; self.photoUrl = photoUrl
        self.me = me; self.coach = coach; self.players = players
    }

    private enum Keys: String, CodingKey { case ref, label, username, photoUrl, me, coach, players }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        ref = (try? c.decodeIfPresent(String.self, forKey: .ref)) ?? nil
        label = try c.decode(String.self, forKey: .label)
        username = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? nil
        photoUrl = (try? c.decodeIfPresent(String.self, forKey: .photoUrl)) ?? nil
        me = (try? c.decodeIfPresent(Bool.self, forKey: .me)) ?? false
        coach = (try? c.decodeIfPresent(Bool.self, forKey: .coach)) ?? false
        players = (try? c.decodeIfPresent([ClassChatPlayer].self, forKey: .players)) ?? []
    }
}

public struct ClassChatMembers: Decodable, Sendable, Equatable {
    public let members: [ClassChatMember]

    public init(members: [ClassChatMember]) { self.members = members }

    private enum Keys: String, CodingKey { case members }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        members = (try? c.decodeIfPresent([ClassChatMember].self, forKey: .members)) ?? []
    }
}

extension Call where Input == ThreadIdInput, Output == ClassChatMembers { public static var listClassChatMembers: Self { .init(.listThreadMembers) } }

public enum ClassChatPeople {
    public static func parentLine(_ names: [String]) -> String? {
        let kept = names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        if kept.isEmpty { return nil }
        if kept.count == 1 { return "\(kept[0])’s parent" }
        return "parent of \(kept.joined(separator: " and "))"
    }

    public static func removable(_ members: [ClassChatMember]) -> [ClassChatMember] {
        members.filter { !$0.me }
    }

    public static func candidates(_ people: [AdultGroupPerson], members: [ClassChatMember], me: String?) -> [AdultGroupPerson] {
        let taken = Set(members.compactMap { $0.username?.lowercased() })
        return people.filter { person in
            if let me, person.userId == me { return false }
            if let username = person.username?.lowercased(), taken.contains(username) { return false }
            return true
        }
    }
}

public enum ClassChatPeopleCopy {
    public static let addPeople = "Add people"
    public static let removePeople = "Remove people"
    public static let add = "Add"
    public static let back = "Back"
    public static let cancel = "Cancel"
    public static let removeFromChat = "Remove from chat"
    public static let pickSomeone = "Pick at least one person."
    public static let noMore = "No more connections."
    public static let added = "Added."
    public static let noMembers = "No members to remove."
    public static let removed = "Removed."

    public static func removeTitle(_ name: String) -> String { "Remove \(name) from this chat?" }
    public static func removeMessage(_ name: String, classTitle: String) -> String {
        "This removes \(name) from \(classTitle), not their booking. The event roster stays unchanged."
    }
}
