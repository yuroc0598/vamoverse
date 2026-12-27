import Foundation

public enum ProfileVisibilityKey: String, Sendable, Equatable, CaseIterable {
    case aboutMe
    case city
    case rating
    case followCounts
    case prices
    case homeCourts
    case credentials
    case openClasses
    case family

    public var defaultVisible: Bool { self != .family }
}

public struct ProfileVisibilitySwitch: Decodable, Sendable, Equatable, Identifiable {
    public let key: String
    public let visible: Bool
    public let note: String?

    public var id: String { key }

    public var known: ProfileVisibilityKey? { ProfileVisibilityKey(rawValue: key) }

    public var coachesStillSeeRating: Bool { note == "coaches_still_see_rating" }

    public init(key: String, visible: Bool, note: String? = nil) {
        self.key = key
        self.visible = visible
        self.note = note
    }
}

public struct ProfileVisibility: Decodable, Sendable, Equatable {
    public let switches: [ProfileVisibilitySwitch]

    public init(switches: [ProfileVisibilitySwitch]) { self.switches = switches }

    public func isOn(_ key: ProfileVisibilityKey) -> Bool {
        switches.first(where: { $0.key == key.rawValue })?.visible ?? key.defaultVisible
    }

    public func note(_ key: ProfileVisibilityKey) -> String? {
        switches.first(where: { $0.key == key.rawValue })?.note
    }

    public var unknownKeys: [String] {
        switches.map({ $0.key }).filter({ ProfileVisibilityKey(rawValue: $0) == nil })
    }
}

private struct FlatKey: CodingKey {
    var stringValue: String
    var intValue: Int?
    init(_ key: String) { stringValue = key }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { return nil }
}

public struct ProfileVisibilityPatch: Encodable, Sendable, Equatable {
    public let values: [String: Bool]

    public init(values: [String: Bool]) { self.values = values }

    public init(_ map: [ProfileVisibilityKey: Bool]) {
        values = Dictionary(uniqueKeysWithValues: map.map({ ($0.key.rawValue, $0.value) }))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: FlatKey.self)
        for (key, value) in values { try c.encode(value, forKey: FlatKey(key)) }
    }
}

public struct OpenClassVisibilityInput: Encodable, Sendable, Equatable {
    public let offeringId: String
    public let visible: Bool

    public init(offeringId: String, visible: Bool) {
        self.offeringId = offeringId
        self.visible = visible
    }
}

public struct OpenClassVisibility: Decodable, Sendable, Equatable {
    public let offeringId: String
    public let visible: Bool

    public init(offeringId: String, visible: Bool) {
        self.offeringId = offeringId
        self.visible = visible
    }
}

extension Call where Input == NoInput, Output == ProfileVisibility { public static var getProfileVisibility: Self { .init(.getProfileVisibility) } }
extension Call where Input == ProfileVisibilityPatch, Output == ProfileVisibility { public static var updateProfileVisibility: Self { .init(.updateProfileVisibility) } }
extension Call where Input == OpenClassVisibilityInput, Output == OpenClassVisibility { public static var setOpenClassVisibility: Self { .init(.setOpenClassVisibility) } }

public enum ProfileVisibilityText {
    public static func note(_ note: String?) -> String? {
        guard note == "coaches_still_see_rating" else { return nil }
        return "Your coaches still see your rating."
    }
}
