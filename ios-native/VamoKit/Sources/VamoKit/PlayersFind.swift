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
    case any, low, high

    public var label: String {
        switch self {
        case .any: "Any"
        case .low: "Up to 3.5"
        case .high: "4.0+"
        }
    }

    public var apiValue: String? {
        switch self {
        case .any: nil
        case .low: "low"
        case .high: "high"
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

public struct PlayersSearchInput: Encodable, Sendable, Equatable {
    public let query: String
    public let adultOnly: Bool
    public let role: String?
    public let level: String?
    public let area: String?
    public let nearMiles: Double?

    public init(query: String, adultOnly: Bool = true, role: String? = nil, level: String? = nil, area: String? = nil, nearMiles: Double? = nil) {
        self.query = query
        self.adultOnly = adultOnly
        self.role = role
        self.level = level
        self.area = area
        self.nearMiles = nearMiles
    }
}

public struct PlayersFilters: Equatable, Sendable {
    public var role = PlayersRole.all
    public var level = PlayersLevel.any
    public var area = PlayersArea.any

    public init() {}

    public var hasFilters: Bool { role != .all || level != .any || area != .any }

    public func isBareDefault(query: String) -> Bool { !hasFilters && query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    public func input(query: String) -> PlayersSearchInput {
        PlayersSearchInput(query: String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(FindSearchInput.maxQueryLength)), adultOnly: true, role: role.apiValue, level: level.apiValue, area: area.apiValue,
                           nearMiles: isBareDefault(query: query) ? PlayersText.nearRadiusMiles : nil)
    }
}

public struct FindPlayerResult: Decodable, Sendable, Equatable, Identifiable {
    public let userId: String
    public let playerId: String?
    public let providerId: String?
    public let slug: String?
    public let name: String
    public let username: String
    public let photoUrl: String?
    public let role: String
    public let roleLabel: String
    public let city: String?
    public let ratingText: String?

    public var id: String { userId }

    private enum Keys: String, CodingKey { case userId, playerId, providerId, slug, name, username, photoUrl, role, roleLabel, city, ratingText }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        playerId = try c.decodeIfPresent(String.self, forKey: .playerId)
        providerId = try c.decodeIfPresent(String.self, forKey: .providerId)
        slug = try c.decodeIfPresent(String.self, forKey: .slug)
        name = try c.decode(String.self, forKey: .name)
        username = try c.decode(String.self, forKey: .username)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        role = try c.decode(String.self, forKey: .role)
        roleLabel = try c.decode(String.self, forKey: .roleLabel)
        city = try c.decodeIfPresent(String.self, forKey: .city)
        ratingText = try c.decodeIfPresent(String.self, forKey: .ratingText)
    }
}

public struct PlayersSearchResult: Decodable, Sendable, Equatable {
    public let results: [FindPlayerResult]
    public let nearApplied: Bool?
    public let nearCity: String?

    private enum Keys: String, CodingKey { case results, nearApplied, nearCity }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        results = try c.decode([FindPlayerResult].self, forKey: .results)
        nearApplied = (try? c.decodeIfPresent(Bool.self, forKey: .nearApplied)) ?? nil
        nearCity = (try? c.decodeIfPresent(String.self, forKey: .nearCity)) ?? nil
    }
}

extension Command where Input == PlayersSearchInput, Output == PlayersSearchResult {
    public static var playersSearch: Self { .init("players.search") }
}

public enum PlayersText {
    public static func subtitle(_ player: FindPlayerResult) -> String {
        [player.city, player.ratingText, player.roleLabel].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func route(_ player: FindPlayerResult) -> AppLink? {
        guard let slug = player.slug, !slug.isEmpty, player.role != "player" else { return nil }
        return .provider(slug: slug)
    }

    public static let nearRadiusMiles = 20.0

    public static func nearHeader(_ result: PlayersSearchResult, query: String, filters: PlayersFilters) -> String? {
        guard result.nearApplied == true, !result.results.isEmpty, filters.isBareDefault(query: query),
              let city = result.nearCity?.trimmingCharacters(in: .whitespacesAndNewlines), !city.isEmpty else { return nil }
        return "Near \(city)"
    }
}
