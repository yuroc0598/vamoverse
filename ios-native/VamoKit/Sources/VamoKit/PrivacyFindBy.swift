import Foundation

// Settings → Privacy → "How people can find me" (per-channel find visibility).
// Switch ON = everyone, OFF = none (the mock draws booleans; the overall
// Everyone/Connections/No one level stays on the legacy visibility row).

public enum FindByLevel: String, Codable, Sendable, Equatable {
    case everyone
    case connections
    case none
}

public struct PrivacyFindBy: Codable, Sendable, Equatable {
    public var findByName: FindByLevel
    public var findByPhone: FindByLevel
    public var findByUsername: FindByLevel
    public var findByEmail: FindByLevel
    public let hasJunior: Bool?
    public let juniorNames: [String]?
    public init(findByName: FindByLevel, findByPhone: FindByLevel, findByEmail: FindByLevel, findByUsername: FindByLevel = .everyone,
                hasJunior: Bool? = nil, juniorNames: [String]? = nil) {
        self.findByName = findByName; self.findByPhone = findByPhone; self.findByUsername = findByUsername; self.findByEmail = findByEmail
        self.hasJunior = hasJunior; self.juniorNames = juniorNames
    }
    private enum Keys: String, CodingKey { case findByName, findByPhone, findByUsername, findByEmail, hasJunior, juniorNames }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        findByName = (try? c.decode(FindByLevel.self, forKey: .findByName)) ?? .everyone
        findByPhone = (try? c.decode(FindByLevel.self, forKey: .findByPhone)) ?? .everyone
        findByUsername = (try? c.decode(FindByLevel.self, forKey: .findByUsername)) ?? .everyone
        findByEmail = (try? c.decode(FindByLevel.self, forKey: .findByEmail)) ?? .everyone
        hasJunior = try? c.decodeIfPresent(Bool.self, forKey: .hasJunior)
        juniorNames = try? c.decodeIfPresent([String].self, forKey: .juniorNames)
    }
}

public struct PrivacyFindBySetInput: Encodable, Sendable {
    public let findByName: FindByLevel?
    public let findByPhone: FindByLevel?
    public let findByUsername: FindByLevel?
    public let findByEmail: FindByLevel?
    public init(findByName: FindByLevel? = nil, findByPhone: FindByLevel? = nil, findByUsername: FindByLevel? = nil, findByEmail: FindByLevel? = nil) {
        self.findByName = findByName; self.findByPhone = findByPhone; self.findByUsername = findByUsername; self.findByEmail = findByEmail
    }
}

extension Command where Input == NoInput, Output == PrivacyFindBy {
    public static var mePrivacyGet: Self { .init("me.privacy.get") }
}

extension Command where Input == PrivacyFindBySetInput, Output == PrivacyFindBy {
    public static var mePrivacySet: Self { .init("me.privacy.set") }
}
