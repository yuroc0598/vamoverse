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

public struct AuthVerifyCodeInput: Encodable, Sendable {
    public let phone: String
    public let code: String
    public let purpose: String
    public init(phone: String, code: String, purpose: String) { self.phone = phone; self.code = code; self.purpose = purpose }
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

extension Command where Input == AuthPhoneInput, Output == AuthStart { public static var authStart: Self { .init("auth.start") } }
extension Command where Input == AuthSendCodeInput, Output == PhoneCodeSent { public static var authSendCode: Self { .init("auth.sendCode") } }
extension Command where Input == AuthVerifyCodeInput, Output == AuthSignedIn { public static var authVerifyCode: Self { .init("auth.verifyCode") } }
extension Command where Input == AuthSignInInput, Output == AuthSignedIn { public static var authSignIn: Self { .init("auth.signIn") } }
extension Command where Input == AuthRefreshInput, Output == AuthRefreshed { public static var authRefresh: Self { .init("auth.refresh") } }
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

extension Command where Input == AuthSignOutInput, Output == Ignored { public static var authSignOut: Self { .init("auth.signOut") } }
extension Command where Input == SetPasswordInput, Output == PasswordSet { public static var accountSetPassword: Self { .init("account.setPassword") } }

public struct SetupKidInput: Encodable, Sendable, Equatable {
    public let displayName: String
    public let birthDate: String
    public let level: LevelInput?
    public let guardianConsent: Bool
    public let interests: [String]
    public init(displayName: String, birthDate: String, level: LevelInput?, guardianConsent: Bool, interests: [String] = []) {
        self.displayName = displayName; self.birthDate = birthDate; self.level = level; self.guardianConsent = guardianConsent; self.interests = interests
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
}

public struct OnboardingDone: Decodable, Sendable, Equatable {
    public struct Kid: Decodable, Sendable, Equatable {
        public let id: String
        public let displayName: String
    }
    public let kids: [Kid]
    public let next: String?
}

extension Command where Input == OnboardingInput, Output == OnboardingDone { public static var onboardingComplete: Self { .init("onboarding.complete") } }

public struct OrderSummary: Decodable, Sendable, Equatable {
    public let id: String
    public let totalCents: Int?
    public let totalText: String
    public let playersText: String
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
    public init(sessionId: String? = nil, eventId: String? = nil, playerIds: [String]? = nil, entries: [OrderEntry]? = nil, method: PayMethod? = nil) {
        self.sessionId = sessionId; self.eventId = eventId; self.playerIds = playerIds; self.entries = entries; self.method = method
    }
}

public struct OrderQuote: Decodable, Sendable, Equatable {
    public struct Line: Decodable, Sendable, Equatable, Hashable {
        public let label: String
        public let amountText: String
    }
    public let playersText: String
    public let lines: [Line]
    public let feeText: String?
    public let totalText: String
    public let totalCents: Int
}

public struct OrderMarkSentInput: Encodable, Sendable {
    public let orderId: String
    public let method: PayMethod
    public init(orderId: String, method: PayMethod) { self.orderId = orderId; self.method = method }
}

public struct OrderSent: Decodable, Sendable, Equatable {
    public let message: String?
}

public struct OrderMarkPaidInput: Encodable, Sendable {
    public let orderId: String
    public let method: PayMethod?
    public init(orderId: String, method: PayMethod?) { self.orderId = orderId; self.method = method }
}

extension Command where Input == OrderMarkPaidInput, Output == OrderSent { public static var ordersMarkPaid: Self { .init("orders.markPaid") } }
extension Command where Input == OrderQuoteInput, Output == OrderQuote { public static var ordersQuote: Self { .init("orders.quote") } }
extension Command where Input == SlotQuoteInput, Output == SlotQuote { public static var slotQuote: Self { .init("availability.slotQuote") } }
extension Command where Input == OrderMarkSentInput, Output == OrderSent { public static var ordersMarkSent: Self { .init("orders.markSent") } }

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

extension Command where Input == NoInput, Output == CoachSetup? { public static var coachSetup: Self { .init("coach.setup") } }
extension Command where Input == NoInput, Output == Ignored { public static var coachDismissSetup: Self { .init("coach.dismissSetup") } }
