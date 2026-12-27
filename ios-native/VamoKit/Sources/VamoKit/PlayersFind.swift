import Foundation

public enum PlayersRole: CaseIterable, Sendable, Equatable {
    case all, coach, hitter, player

    public var label: String {
        switch self {
        case .all: "All"
        case .coach: "Coach"
        case .hitter: "Paid hitting"
        case .player: "Player"
        }
    }

    public var apiValue: String? {
        switch self {
        case .all: nil
        case .coach: "coach"
        case .hitter: "hitter"
        case .player: "player"
        }
    }
}

public enum PlayersLevel: CaseIterable, Sendable, Equatable {
    case any, mine

    public var label: String {
        switch self {
        case .any: "All levels"
        case .mine: "My level"
        }
    }

    public var apiValue: String? {
        switch self {
        case .any: nil
        case .mine: "mine"
        }
    }
}

public enum PlayersArea: CaseIterable, Sendable, Equatable {
    case any, fremont, sanJose, oakland

    public var label: String {
        switch self {
        case .any: "Any"
        case .fremont: "Fremont"
        case .sanJose: "San Jose"
        case .oakland: "Oakland"
        }
    }

    public var apiValue: String? {
        switch self {
        case .any: nil
        default: label
        }
    }
}

public enum PlayersMyLevel: Equatable, Sendable {
    case selfRating
    case child(String)
    case pick(scale: String, value: Double)
}

public struct PlayersSearchInput: Encodable, Sendable, Equatable {
    public let query: String
    public let adultOnly: Bool
    public let role: String?
    public let level: String?
    public let levelScale: String?
    public let levelValue: Double?
    public let area: String?
    public let nearMiles: Double?

    public init(query: String, adultOnly: Bool = true, role: String? = nil, level: String? = nil, levelScale: String? = nil, levelValue: Double? = nil, area: String? = nil, nearMiles: Double? = nil) {
        self.query = query
        self.adultOnly = adultOnly
        self.role = role
        self.level = level
        self.levelScale = levelScale
        self.levelValue = levelValue
        self.area = area
        self.nearMiles = nearMiles
    }
}

public struct PlayersFilters: Equatable, Sendable {
    public var role = PlayersRole.all
    public var level = PlayersLevel.any
    public var myLevel: PlayersMyLevel?
    public var area = PlayersArea.any

    public init() {}

    public var hasFilters: Bool { role != .all || level != .any || area != .any }

    public var activeFilterCount: Int { (level != .any ? 1 : 0) + (area != .any ? 1 : 0) }

    public func isBareDefault(query: String) -> Bool { !hasFilters && query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    public func pair(viewer: FindViewer) -> (scale: String, value: Double)? {
        switch myLevel {
        case .child(let id):
            guard let rating = viewer.children.first(where: { $0.id == id })?.basis.preferred else { return nil }
            return (rating.scale, rating.value)
        case .pick(let scale, let value):
            return (scale, value)
        case .selfRating, nil:
            return nil
        }
    }

    public func input(query: String, viewer: FindViewer = FindViewer(children: [])) -> PlayersSearchInput {
        let pair = level == .mine ? pair(viewer: viewer) : nil
        return PlayersSearchInput(query: String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(FindSearchInput.maxQueryLength)), adultOnly: true, role: role.apiValue, level: level.apiValue, levelScale: pair?.scale, levelValue: pair?.value, area: area.apiValue,
                                  nearMiles: isBareDefault(query: query) ? PlayersText.nearRadiusMiles : nil)
    }
}

public enum FindSafe {
    public static func isID(_ text: String) -> Bool {
        let scalars = text.unicodeScalars
        guard (1...80).contains(scalars.count) else { return false }
        return scalars.allSatisfy { ($0.value >= 48 && $0.value <= 57) || ($0.value >= 65 && $0.value <= 90) || ($0.value >= 97 && $0.value <= 122) || $0 == "_" || $0 == "-" }
    }

    public static func isSlug(_ text: String) -> Bool {
        let scalars = Array(text.unicodeScalars)
        guard (1...80).contains(scalars.count) else { return false }
        func alnum(_ s: Unicode.Scalar) -> Bool { (s.value >= 48 && s.value <= 57) || (s.value >= 97 && s.value <= 122) }
        return alnum(scalars[0]) && scalars.dropFirst().allSatisfy { alnum($0) || $0 == "-" }
    }
}

public struct PlayerTarget: Decodable, Sendable, Equatable {
    public let kind: String
    public let slug: String?
    public let userId: String?
    public let href: String

    public init(kind: String, slug: String?, userId: String?, href: String) {
        self.kind = kind
        self.slug = slug
        self.userId = userId
        self.href = href
    }

    public var route: AppLink? {
        switch kind {
        case "provider":
            guard let slug, FindSafe.isSlug(slug), href == "/p/\(slug)" else { return nil }
            return .provider(slug: slug)
        case "adult":
            guard let userId, FindSafe.isID(userId), href == "/players/\(userId)" else { return nil }
            return .player(userId: userId)
        default:
            return nil
        }
    }
}

public struct FindPlayerResult: Decodable, Sendable, Equatable, Identifiable {
    public let userId: String
    public let playerId: String?
    public let name: String
    public let username: String
    public let photoUrl: String?
    public let role: String
    public let roleLabel: String
    public let city: String?
    public let area: String?
    public let ntrp: Double?
    public let utr: Double?
    public let ratingText: String?
    public let isStudent: Bool?
    public let target: PlayerTarget?

    public var id: String { userId }

    private enum Keys: String, CodingKey { case userId, playerId, name, username, photoUrl, role, roleLabel, city, area, ntrp, utr, ratingText, isStudent, target }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        playerId = try c.decodeIfPresent(String.self, forKey: .playerId)
        name = try c.decode(String.self, forKey: .name)
        username = try c.decode(String.self, forKey: .username)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        role = try c.decode(String.self, forKey: .role)
        roleLabel = try c.decode(String.self, forKey: .roleLabel)
        city = try c.decodeIfPresent(String.self, forKey: .city)
        area = try c.decodeIfPresent(String.self, forKey: .area)
        ntrp = PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)
        utr = PlayerPickerModel.decodeNtrp(c, forKey: .utr)
        ratingText = try c.decodeIfPresent(String.self, forKey: .ratingText)
        isStudent = try c.decodeIfPresent(Bool.self, forKey: .isStudent)
        target = (try? c.decodeIfPresent(PlayerTarget.self, forKey: .target)) ?? nil
    }

    public init(userId: String, name: String, username: String, photoUrl: String?, role: String, roleLabel: String, city: String?, ratingText: String?, target: PlayerTarget?, playerId: String? = nil, isStudent: Bool? = nil, area: String? = nil, ntrp: Double? = nil, utr: Double? = nil) {
        self.userId = userId
        self.playerId = playerId
        self.name = name
        self.username = username
        self.photoUrl = photoUrl
        self.role = role
        self.roleLabel = roleLabel
        self.city = city
        self.area = area
        self.ntrp = ntrp
        self.utr = utr
        self.ratingText = ratingText
        self.isStudent = isStudent
        self.target = target
    }
}

public struct PlayerProfileInput: Encodable, Sendable, Equatable {
    public let userId: String

    public init(userId: String) { self.userId = userId }
}

public struct PersonInvitePlayer: Decodable, Sendable, Equatable {
    public let playerId: String
    public let name: String
}

public struct PersonChild: Decodable, Sendable, Equatable {
    public let playerId: String
    public let name: String?
    public let photoUrl: String?
}

public struct PersonInvite: Decodable, Sendable, Equatable {
    public let players: [PersonInvitePlayer]
}

public struct PlayerProfile: Decodable, Sendable, Equatable {
    public let userId: String
    public let name: String
    public let username: String
    public let photoUrl: String?
    public let roleLabel: String
    public let city: String?
    public let ratingText: String?
    public let target: PlayerTarget?
    public let aboutMe: String?
    public let connection: String?
    public let blocked: String?
    public let follow: DirectFollowState?
    public let followCounts: PersonFollowCounts?
    public let invite: PersonInvite?
    public let children: [PersonChild]?

    private enum Keys: String, CodingKey { case userId, name, username, photoUrl, roleLabel, city, ratingText, target, aboutMe, connection, blocked, follow, followCounts, invite, children }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
        username = try c.decode(String.self, forKey: .username)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        roleLabel = try c.decode(String.self, forKey: .roleLabel)
        city = try c.decodeIfPresent(String.self, forKey: .city)
        ratingText = try c.decodeIfPresent(String.self, forKey: .ratingText)
        target = (try? c.decodeIfPresent(PlayerTarget.self, forKey: .target)) ?? nil
        aboutMe = try c.decodeIfPresent(String.self, forKey: .aboutMe)
        connection = (try? c.decodeIfPresent(String.self, forKey: .connection)) ?? nil
        blocked = (try? c.decodeIfPresent(String.self, forKey: .blocked)) ?? nil
        follow = (try? c.decodeIfPresent(DirectFollowState.self, forKey: .follow)) ?? nil
        followCounts = (try? c.decodeIfPresent(PersonFollowCounts.self, forKey: .followCounts)) ?? nil
        invite = (try? c.decodeIfPresent(PersonInvite.self, forKey: .invite)) ?? nil
        children = (try? c.decodeIfPresent([PersonChild].self, forKey: .children)) ?? nil
    }

    public init(userId: String, name: String, username: String, photoUrl: String?, roleLabel: String, city: String?, ratingText: String?, target: PlayerTarget?, aboutMe: String? = nil, connection: String? = nil, blocked: String? = nil, follow: DirectFollowState? = nil, followCounts: PersonFollowCounts? = nil, invite: PersonInvite? = nil, children: [PersonChild]? = nil) {
        self.userId = userId
        self.name = name
        self.username = username
        self.photoUrl = photoUrl
        self.roleLabel = roleLabel
        self.city = city
        self.ratingText = ratingText
        self.target = target
        self.aboutMe = aboutMe
        self.connection = connection
        self.blocked = blocked
        self.follow = follow
        self.followCounts = followCounts
        self.invite = invite
        self.children = children
    }

    public var providerSlug: String? {
        guard case .provider(let slug, _)? = target?.route else { return nil }
        return slug
    }
}

extension Call where Input == PlayerProfileInput, Output == PlayerProfile { public static var getPerson: Self { .init(.getPerson) } }

public enum PlayerProfileText {
    public static let unavailable = "This person isn’t available."
    public static let loadFailed = "Something went wrong."

    public static func isUnavailable(_ error: APIError) -> Bool { error.status == 404 || error.code == "not_found" }

    public static func message(_ error: APIError) -> String { isUnavailable(error) ? unavailable : loadFailed }

    public static func line(_ profile: PlayerProfile) -> String {
        PlayersText.line(roleLabel: profile.roleLabel, rating: profile.ratingText, city: profile.city, username: profile.username)
    }
}

public struct FindLevelBasis: Decodable, Sendable, Equatable {
    public let scale: String
    public let value: Double
}

public struct PlayersSearchResult: Decodable, Sendable, Equatable {
    public let results: [FindPlayerResult]
    public let nearApplied: Bool?
    public let nearCity: String?
    public let levelBasis: FindLevelBasis?

    private enum Keys: String, CodingKey { case results, nearApplied, nearCity, levelBasis }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        results = try c.decode([FindPlayerResult].self, forKey: .results)
        nearApplied = (try? c.decodeIfPresent(Bool.self, forKey: .nearApplied)) ?? nil
        nearCity = (try? c.decodeIfPresent(String.self, forKey: .nearCity)) ?? nil
        levelBasis = (try? c.decodeIfPresent(FindLevelBasis.self, forKey: .levelBasis)) ?? nil
    }
}

extension Call where Input == PlayersSearchInput, Output == PlayersSearchResult { public static var searchPeople: Self { .init(.searchPeople) } }

public enum PlayersText {
    public static func line(roleLabel: String, rating: String?, city: String?, username: String) -> String {
        [roleLabel, rating, city, username.isEmpty ? nil : "@\(username)"].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func subtitle(_ player: FindPlayerResult) -> String {
        line(roleLabel: player.roleLabel, rating: player.ratingText, city: player.city, username: player.username)
    }

    public static func route(_ player: FindPlayerResult) -> AppLink? { player.target?.route }

    public static let nearRadiusMiles = 20.0

    public static func nearHeader(_ result: PlayersSearchResult, query: String, filters: PlayersFilters) -> String? {
        guard result.nearApplied == true, !result.results.isEmpty, filters.isBareDefault(query: query),
              let city = result.nearCity?.trimmingCharacters(in: .whitespacesAndNewlines), !city.isEmpty else { return nil }
        return "Near \(city)"
    }
}
