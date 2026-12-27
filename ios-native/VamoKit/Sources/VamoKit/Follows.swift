import Foundation

public struct DirectFollowState: Decodable, Sendable, Equatable {
    public let following: Bool
    public let followedBy: Bool
    public let connected: Bool

    public init(following: Bool, followedBy: Bool, connected: Bool) {
        self.following = following
        self.followedBy = followedBy
        self.connected = connected
    }
}

public struct FollowResult: Decodable, Sendable, Equatable {
    public let following: Bool
    public let connected: Bool
    public let created: Bool?

    private enum Keys: String, CodingKey { case following, connected, created }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        following = try c.decode(Bool.self, forKey: .following)
        connected = try c.decode(Bool.self, forKey: .connected)
        created = try c.decodeIfPresent(Bool.self, forKey: .created)
    }

    public init(following: Bool, connected: Bool, created: Bool? = nil) {
        self.following = following
        self.connected = connected
        self.created = created
    }
}

public struct FollowPersonInput: Encodable, Sendable, Equatable {
    public let userId: String
    public let requestId: String?

    public init(userId: String, requestId: String? = nil) {
        self.userId = userId
        self.requestId = requestId
    }
}

public struct UnfollowPersonInput: Encodable, Sendable, Equatable {
    public let userId: String

    public init(userId: String) { self.userId = userId }
}

public struct FollowListInput: Encodable, Sendable, Equatable {
    public let limit: Int?
    public let cursor: String?

    public init(limit: Int? = nil, cursor: String? = nil) {
        self.limit = limit
        self.cursor = cursor
    }
}

public struct FollowedPerson: Decodable, Sendable, Equatable, Identifiable {
    public let userId: String
    public let name: String
    public let username: String?
    public let photoUrl: String?
    public let city: String?
    public let roleLabel: String
    public let following: Bool
    public let followedBy: Bool
    public let connected: Bool
    public let isNew: Bool?

    public var id: String { userId }

    private enum Keys: String, CodingKey { case userId, name, username, photoUrl, city, roleLabel, following, followedBy, connected, isNew }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
        username = try c.decodeIfPresent(String.self, forKey: .username)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        city = try c.decodeIfPresent(String.self, forKey: .city)
        roleLabel = try c.decode(String.self, forKey: .roleLabel)
        following = try c.decode(Bool.self, forKey: .following)
        followedBy = try c.decode(Bool.self, forKey: .followedBy)
        connected = try c.decode(Bool.self, forKey: .connected)
        isNew = try c.decodeIfPresent(Bool.self, forKey: .isNew)
    }

    public init(userId: String, name: String, username: String?, photoUrl: String?, city: String?, roleLabel: String, following: Bool, followedBy: Bool, connected: Bool, isNew: Bool? = nil) {
        self.userId = userId
        self.name = name
        self.username = username
        self.photoUrl = photoUrl
        self.city = city
        self.roleLabel = roleLabel
        self.following = following
        self.followedBy = followedBy
        self.connected = connected
        self.isNew = isNew
    }
}

public struct FollowCounts: Decodable, Sendable, Equatable {
    public let following: Int
    public let followers: Int
    public let connected: Int
    public let newFollowers: Int

    public init(following: Int, followers: Int, connected: Int, newFollowers: Int) {
        self.following = following
        self.followers = followers
        self.connected = connected
        self.newFollowers = newFollowers
    }
}

public struct PersonFollowCounts: Decodable, Sendable, Equatable {
    public let following: Int
    public let followers: Int

    public init(following: Int, followers: Int) {
        self.following = following
        self.followers = followers
    }
}

extension Call where Input == FollowPersonInput, Output == FollowResult { public static var followPerson: Self { .init(.followPerson) } }
extension Call where Input == UnfollowPersonInput, Output == Ignored { public static var unfollowPerson: Self { .init(.unfollowPerson) } }
extension Call where Input == FollowListInput, Output == Page<FollowedPerson> { public static var listFollowing: Self { .init(.listFollowing) } }
extension Call where Input == FollowListInput, Output == Page<FollowedPerson> { public static var listFollowers: Self { .init(.listFollowers) } }
extension Call where Input == FollowListInput, Output == Page<FollowedPerson> { public static var listConnected: Self { .init(.listConnected) } }
extension Call where Input == NoInput, Output == Ignored { public static var markFollowersSeen: Self { .init(.markFollowersSeen) } }

public enum FollowText {
    public static func detail(_ person: FollowedPerson) -> String {
        [person.roleLabel, person.city].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func isNew(_ person: FollowedPerson) -> Bool { person.isNew == true }
}
