import Foundation

public struct AuthSession: Codable, Sendable, Equatable {
    public let token: String
    public let refreshToken: String?
    public let expiresAt: Date?
}

public struct AuthPhoneInput: Encodable, Sendable {
    public let phone: String
    public init(phone: String) { self.phone = phone }
}

public struct AuthStart: Decodable, Sendable, Equatable {
    public let phone: String
    public let phoneText: String?
    public let step: String
    public let code: PhoneCodeSent?
}

public struct AuthSendCodeInput: Encodable, Sendable {
    public let phone: String
    public let purpose: String
    public init(phone: String, purpose: String) { self.phone = phone; self.purpose = purpose }
}

public struct AuthSignInInput: Encodable, Sendable {
    public let phone: String
    public let password: String
    public init(phone: String, password: String) { self.phone = phone; self.password = password }
}

public struct AuthSignedIn: Decodable, Sendable, Equatable {
    public let session: AuthSession
    public let next: String?
}

public struct AuthRefreshInput: Encodable, Sendable {
    public let refreshToken: String
    public init(refreshToken: String) { self.refreshToken = refreshToken }
}

public struct AuthRefreshed: Decodable, Sendable, Equatable {
    public let session: AuthSession
}

public struct SetPasswordInput: Encodable, Sendable {
    public let password: String
    public let currentPassword: String?
    public init(password: String, currentPassword: String? = nil) { self.password = password; self.currentPassword = currentPassword }
}

public struct PasswordSet: Decodable, Sendable, Equatable {
    public let next: String?
}

extension Call where Input == AuthPhoneInput, Output == AuthStart { public static var startSignIn: Self { .init(.startSignIn) } }
extension Call where Input == AuthSendCodeInput, Output == PhoneCodeSent { public static var sendSignInCode: Self { .init(.sendSignInCode) } }
extension Call where Input == AuthSignInInput, Output == AuthSignedIn { public static var signIn: Self { .init(.signIn) } }
extension Call where Input == AuthRefreshInput, Output == AuthRefreshed { public static var refreshSession: Self { .init(.refreshSession) } }
public struct AuthSignOutInput: Encodable, Sendable, Equatable {
    public let token: String
    public let deviceToken: String?
    public init(token: String, deviceToken: String? = nil) {
        self.token = token
        self.deviceToken = deviceToken
    }
}

public enum SignOutRequest {
    public static func input(refreshToken: String?, accessToken: String, deviceToken: String?) -> AuthSignOutInput {
        let credential = refreshToken.flatMap { $0.isEmpty ? nil : $0 } ?? accessToken
        let device = deviceToken.flatMap { $0.isEmpty ? nil : $0 }
        return AuthSignOutInput(token: credential, deviceToken: device)
    }
}

extension Call where Input == AuthSignOutInput, Output == Ignored { public static var signOut: Self { .init(.signOut) } }
extension Call where Input == SetPasswordInput, Output == PasswordSet { public static var setPassword: Self { .init(.setPassword) } }

public struct SetupKidInput: Encodable, Sendable, Equatable {
    public let displayName: String
    public let birthDate: String?
    public let birthYear: Int?
    public let level: LevelInput?
    public let guardianConsent: Bool
    public let interests: [String]
    public init(displayName: String, birthDate: String? = nil, level: LevelInput?, guardianConsent: Bool, interests: [String] = [], birthYear: Int? = nil) {
        self.displayName = displayName; self.birthDate = birthDate; self.birthYear = birthYear; self.level = level; self.guardianConsent = guardianConsent; self.interests = interests
    }

    private enum Keys: String, CodingKey { case displayName, birthDate, birthYear, level, guardianConsent, interests }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(displayName, forKey: .displayName)
        try c.encodeIfPresent(birthDate, forKey: .birthDate)
        try c.encodeIfPresent(birthYear, forKey: .birthYear)
        try c.encodeIfPresent(level, forKey: .level)
        try c.encode(guardianConsent, forKey: .guardianConsent)
        try c.encode(interests, forKey: .interests)
    }
}

public struct OnboardingInput: Encodable, Sendable {
    public let displayName: String
    public let username: String?
    public let adult: Bool
    public let playsTennis: Bool
    public let level: LevelInput?
    public let goals: [String]
    public let city: String?
    public let booksForKids: Bool
    public let kids: [SetupKidInput]
    public let offersCoaching: Bool
    public let offersHitting: Bool
    public init(displayName: String, username: String? = nil, adult: Bool, playsTennis: Bool, level: LevelInput?, goals: [String] = [], city: String? = nil,
                booksForKids: Bool, kids: [SetupKidInput], offersCoaching: Bool, offersHitting: Bool) {
        self.displayName = displayName; self.username = username; self.adult = adult; self.playsTennis = playsTennis; self.level = level
        self.goals = goals; self.city = city; self.booksForKids = booksForKids; self.kids = kids; self.offersCoaching = offersCoaching; self.offersHitting = offersHitting
    }

    private enum Keys: String, CodingKey { case displayName, username, adult, playsTennis, level, goals, city, booksForKids, kids, offersCoaching, offersHitting }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(displayName, forKey: .displayName)
        try c.encodeIfPresent(username, forKey: .username)
        try c.encode(adult, forKey: .adult)
        try c.encode(playsTennis, forKey: .playsTennis)
        try c.encodeIfPresent(level, forKey: .level)
        try c.encode(goals, forKey: .goals)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encode(booksForKids, forKey: .booksForKids)
        try c.encode(kids, forKey: .kids)
        try c.encode(offersCoaching, forKey: .offersCoaching)
        try c.encode(offersHitting, forKey: .offersHitting)
    }
}

public struct OnboardingDone: Decodable, Sendable, Equatable {
    public struct Kid: Decodable, Sendable, Equatable {
        public let id: String
        public let displayName: String
    }
    public let kids: [Kid]
    public let next: String?
}

extension Call where Input == OnboardingInput, Output == OnboardingDone { public static var completeOnboarding: Self { .init(.completeOnboarding) } }

public struct PayFor: Decodable, Sendable, Equatable {
    public let ids: [String]
    public let playersText: String

    public init(ids: [String], playersText: String) { self.ids = ids; self.playersText = playersText }

    public func players(_ quote: CancelQuote?) -> [CancelQuotePlayer] {
        (quote?.players ?? []).filter { ids.contains($0.registrationId ?? $0.bookingId ?? "") }
    }

    public func title(_ title: String, item: String, covers: [String]?) -> String {
        guard let covers, ids.contains(where: { !covers.contains($0) }) else { return title }
        return "\(item) · \(playersText)"
    }
}

public struct OrderSummary: Decodable, Sendable, Equatable {
    public let id: String
    public let totalCents: Int?
    public let totalText: String
    public let playersText: String
}

public struct OrderStatus: Decodable, Sendable, Equatable {
    public let side: String
    public let state: String
    public let held: Bool
    public let label: String
}

public struct OrderEntry: Encodable, Sendable, Equatable {
    public let playerId: String
    public let optionId: String
    public let partnerCode: String?
    public let lookingForPartner: Bool?
    public init(playerId: String, optionId: String, partnerCode: String? = nil, lookingForPartner: Bool? = nil) {
        self.playerId = playerId; self.optionId = optionId; self.partnerCode = partnerCode; self.lookingForPartner = lookingForPartner
    }
}

public struct OrderQuoteInput: Encodable, Sendable, Equatable {
    public let sessionId: String?
    public let eventId: String?
    public let playerIds: [String]?
    public let entries: [OrderEntry]?
    public let method: PayMethod?
    public let `repeat`: RepeatInput?
    public init(sessionId: String? = nil, eventId: String? = nil, playerIds: [String]? = nil, entries: [OrderEntry]? = nil, method: PayMethod? = nil, `repeat`: RepeatInput? = nil) {
        self.sessionId = sessionId; self.eventId = eventId; self.playerIds = playerIds; self.entries = entries; self.method = method; self.repeat = `repeat`
    }
}

public struct OrderQuote: Decodable, Sendable, Equatable {
    public struct Line: Decodable, Sendable, Equatable, Hashable {
        public let label: String
        public let amountText: String
    }
    public struct Kid: Decodable, Sendable, Equatable {
        public let playerId: String?
        public let name: String?
        public let status: String?
        public let reason: String?
        public let lessons: Int
        public let dates: [QuoteDate]?
    }
    public struct QuoteDate: Decodable, Sendable, Equatable {
        public let sessionId: String?
        public let startsAt: Date
        public let priceCents: Int
        public let status: String?
        public let feeCents: Int?
        public let chargeAt: Date?
    }
    public struct Ask: Decodable, Sendable, Equatable {
        public let text: String
        public let label: String
        public let playerIds: [String]
        public let waitlistPlayerIds: [String]
        public let requestPlayerIds: [String]

        private enum Keys: String, CodingKey { case text, label, playerIds, waitlistPlayerIds, requestPlayerIds }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            text = (try? c.decode(String.self, forKey: .text)) ?? ""
            label = (try? c.decode(String.self, forKey: .label)) ?? ""
            playerIds = ((try? c.decode([String?].self, forKey: .playerIds)) ?? []).compactMap { $0 }
            waitlistPlayerIds = ((try? c.decode([String?].self, forKey: .waitlistPlayerIds)) ?? []).compactMap { $0 }
            requestPlayerIds = ((try? c.decode([String?].self, forKey: .requestPlayerIds)) ?? []).compactMap { $0 }
        }
    }
    public let playersText: String
    public let lines: [Line]
    public let feeText: String?
    public let totalText: String
    public let totalCents: Int
    public let players: [Kid]?
    public let ask: Ask?
    public let notes: [String]?
    public let repeatText: String?
    public let repeatVersion: String?
    public let howToPay: HowToPay?
}

public struct OrderMarkSentInput: Encodable, Sendable {
    public let orderId: String
    public let method: PayMethod
    public init(orderId: String, method: PayMethod) { self.orderId = orderId; self.method = method }
}

public struct OrderIdInput: Encodable, Sendable {
    public let orderId: String
    public init(orderId: String) { self.orderId = orderId }
}

public struct OrderSent: Decodable, Sendable, Equatable {
    public let message: String?
}

public struct OrderMarkPaidInput: Encodable, Sendable {
    public let orderId: String
    public let method: PayMethod?
    public init(orderId: String, method: PayMethod?) { self.orderId = orderId; self.method = method }
}

extension Call where Input == OrderMarkPaidInput, Output == OrderSent { public static var markOrderPaid: Self { .init(.markOrderPaid) } }
extension Call where Input == OrderQuoteInput, Output == OrderQuote { public static var quoteOrder: Self { .init(.quoteOrder) } }
extension Call where Input == SlotQuoteInput, Output == SlotQuote { public static var quoteOpenTime: Self { .init(.quoteOpenTime) } }
extension Call where Input == OrderMarkSentInput, Output == OrderSent { public static var markOrderSent: Self { .init(.markOrderSent) } }
extension Call where Input == OrderIdInput, Output == CheckoutLink { public static var payOrderByCard: Self { .init(.payOrderByCard) } }

public struct CoachSetup: Decodable, Sendable, Equatable {
    public struct Option: Decodable, Sendable, Equatable, Hashable {
        public let label: String
        public let href: String
    }
    public struct Item: Decodable, Sendable, Equatable, Identifiable {
        public let key: String
        public let title: String
        public let text: String?
        public let done: Bool
        public let actionLabel: String?
        public let href: String?
        public let options: [Option]?
        public var id: String { key }
    }
    public struct Share: Decodable, Sendable, Equatable {
        public let url: URL
        public let text: String?
        public let label: String
    }
    public let title: String
    public let items: [Item]
    public let share: Share?
}

extension Call where Input == NoInput, Output == CoachSetup? { public static var getCoachSetup: Self { .init(.getCoachSetup) } }

public struct CoachSetupFlow: Decodable, Sendable, Equatable {
    public struct Step: Decodable, Sendable, Equatable {
        public let key: String
        public let done: Bool
    }
    public let steps: [Step]
    public let missing: [String]

    private enum Keys: String, CodingKey { case steps, missing }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        steps = try c.decode([Step].self, forKey: .steps)
        missing = (try? c.decodeIfPresent([String].self, forKey: .missing)) ?? steps.filter { !$0.done }.map(\.key)
    }
}

extension Call where Input == NoInput, Output == CoachSetupFlow { public static var getCoachSetupSteps: Self { .init(.getCoachSetupSteps) } }
extension Call where Input == NoInput, Output == Ignored { public static var dismissCoachSetup: Self { .init(.dismissCoachSetup) } }

public enum SetupResume {
    public static func firstMissingStep(rateCents: Int?, minutes: Int?, missing: [String]) -> Int {
        if rateCents == nil || minutes == nil { return 1 }
        if missing.contains("hours") { return 2 }
        if missing.contains("pay") { return 3 }
        return 1
    }
}

public struct SetupLaterInput: Encodable, Sendable, Equatable {
    public let adult: Bool
    public let displayName: String?
    public let city: String?
    public let roles: [String]
    public let level: LevelInput?
    public let goals: [String]
    public let kids: [SetupKidInput]
    public init(adult: Bool, displayName: String? = nil, city: String? = nil, roles: [String], level: LevelInput? = nil, goals: [String] = [], kids: [SetupKidInput] = []) {
        self.adult = adult; self.displayName = displayName; self.city = city; self.roles = roles; self.level = level; self.goals = goals; self.kids = kids
    }

    private enum Keys: String, CodingKey { case adult, displayName, city, roles, level, goals, kids }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(adult, forKey: .adult)
        try c.encodeIfPresent(displayName, forKey: .displayName)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encode(roles, forKey: .roles)
        try c.encodeIfPresent(level, forKey: .level)
        try c.encode(goals, forKey: .goals)
        try c.encode(kids, forKey: .kids)
    }
}

extension Call where Input == SetupLaterInput, Output == OnboardingDone { public static var setupLater: Self { .init(.setupLater) } }
