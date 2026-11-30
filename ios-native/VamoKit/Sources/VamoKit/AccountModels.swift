import Foundation

public struct PhoneCodeSent: Codable, Sendable, Equatable {
    public let phone: String
    public let phoneText: String?
    public let expiresAt: Date
    public let resendAt: Date
    public let attemptsLeft: Int

    public init(phone: String, phoneText: String? = nil, expiresAt: Date, resendAt: Date, attemptsLeft: Int) {
        self.phone = phone; self.phoneText = phoneText; self.expiresAt = expiresAt; self.resendAt = resendAt; self.attemptsLeft = attemptsLeft
    }
}

public struct PhoneVerified: Codable, Sendable, Equatable {
    public let phone: String
    public let phoneText: String?
    public let phoneVerified: Bool
    public let phoneVerifiedAt: Date
}

public struct SendPhoneCodeInput: Encodable, Sendable {
    public let phone: String
    public init(phone: String) { self.phone = phone }
}

public struct VerifyPhoneInput: Encodable, Sendable {
    public let phone: String
    public let code: String
    public init(phone: String, code: String) { self.phone = phone; self.code = code }
}

public struct Rating: Codable, Sendable, Equatable, Hashable {
    public let system: String
    public let value: Double
    public let source: String

    public init(system: String, value: Double, source: String) { self.system = system; self.value = value; self.source = source }
}

public struct TierOptions: Codable, Sendable, Equatable {
    public struct Option: Codable, Sendable, Equatable, Identifiable, Hashable {
        public let value: String
        public let label: String
        public let juniorsOnly: Bool
        public var id: String { value }
    }
    public let tiers: [Option]
}

public struct TierOptionsInput: Encodable, Sendable {
    public let playerId: String?
    public let junior: Bool?
    public init(playerId: String? = nil, junior: Bool? = nil) { self.playerId = playerId; self.junior = junior }
}

public struct LevelInput: Codable, Sendable, Equatable {
    public var utrSingles: Double?
    public var utrDoubles: Double?
    public var ntrp: Double?
    public var wtn: Double?
    public var utrProfileId: String?
    public var tier: String?

    public init(utrSingles: Double? = nil, utrDoubles: Double? = nil, ntrp: Double? = nil, wtn: Double? = nil, utrProfileId: String? = nil, tier: String? = nil) {
        self.utrSingles = utrSingles; self.utrDoubles = utrDoubles; self.ntrp = ntrp; self.wtn = wtn
        self.utrProfileId = utrProfileId; self.tier = tier
    }

    public var hasRating: Bool { [utrSingles, utrDoubles, ntrp, wtn].contains { $0 != nil } }
    public var isEmpty: Bool { !hasRating && tier == nil }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(utrSingles, forKey: .utrSingles)
        try c.encode(utrDoubles, forKey: .utrDoubles)
        try c.encode(ntrp, forKey: .ntrp)
        try c.encode(wtn, forKey: .wtn)
        try c.encode(utrProfileId, forKey: .utrProfileId)
        try c.encode(hasRating ? nil : tier, forKey: .tier)
    }
}

public struct SetLevelInput: Encodable, Sendable {
    public let playsTennis: Bool
    public let level: LevelInput?
    public init(playsTennis: Bool, level: LevelInput?) { self.playsTennis = playsTennis; self.level = level }
}

public struct SetTextsInput: Encodable, Sendable {
    public let notifySms: Bool
    public init(notifySms: Bool) { self.notifySms = notifySms }
}

extension Command where Input == SendPhoneCodeInput, Output == PhoneCodeSent {
    public static var accountSendPhoneCode: Self { .init("account.sendPhoneCode") }
}

extension Command where Input == VerifyPhoneInput, Output == PhoneVerified {
    public static var accountVerifyPhone: Self { .init("account.verifyPhone") }
}

extension Command where Input == SetLevelInput, Output == Account {
    public static var accountSetLevel: Self { .init("account.setLevel") }
}

extension Command where Input == SetTextsInput, Output == Account {
    public static var accountSetTexts: Self { .init("account.setTexts") }
}

extension Command where Input == TierOptionsInput, Output == TierOptions {
    public static var profileTierOptions: Self { .init("profile.tierOptions") }
}
