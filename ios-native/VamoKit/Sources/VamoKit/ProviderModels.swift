import Foundation

public struct ProviderSettings: Decodable, Sendable, Equatable {
    public let id: String
    public let slug: String
    public let displayName: String
    public let offersCoaching: Bool
    public let offersHitting: Bool
    public let headline: String?
    public let bio: String?
    public let homeArea: String?
    public let timezone: String
    public let ratePrivateCents: Int?
    public let rateSemiPrivateCents: Int?
    public let rateGroupCents: Int?
    public let rateHittingCents: Int?
    public let cancelWindowHours: Int
    public let lateCancelFeePct: Int
    public let noShowFeePct: Int
    public let listed: Bool
    public let chargesEnabled: Bool
    public let payoutsEnabled: Bool
    public let stripeAccountId: String?
    public let safetyStatus: String
    public let payHow: PayHow

    public func rate(for kind: String) -> Int? {
        switch kind {
        case "private": ratePrivateCents
        case "semi_private": rateSemiPrivateCents
        case "group": rateGroupCents
        case "hitting": rateHittingCents
        default: nil
        }
    }
}

public struct RosterEntry: Decodable, Sendable, Equatable, Identifiable {
    public let bookingId: String
    public let playerId: String?
    public let playerName: String
    public let junior: Bool
    public let contactName: String?
    public let ratings: [Rating]?
    public let tier: String?
    public let status: String
    public let payMethod: PayMethod?
    public let paymentStatus: String
    public let priceCents: Int
    public let owedCents: Int?
    public let lastRemindedAt: Date?
    public let canRemind: Bool?
    public let actions: RosterActions?
    public let sentClaim: SentClaim?
    public let refundDirect: RefundDirect?
    public let refundSent: RefundSent?
    public var id: String { bookingId }
}

public struct RosterActions: Decodable, Sendable, Equatable {
    public let markPaid: Bool
    public let waive: Bool
    public let remind: Bool
    public let remove: Bool
    public let approve: Bool
    public let decline: Bool
    public let attendance: Bool
    public let notReceived: Bool
    public let refundSent: Bool
}

public struct Offering: Decodable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let kind: String
    public let title: String
    public let description: String?
    public let discipline: String?
    public let audience: String
    public let capacity: Int
    public let priceCents: Int
    public let methods: [PayMethod]
    public let cardTiming: String?
    public let acceptsCredits: Bool
    public let levelSystem: String?
    public let levelMin: Double?
    public let levelMax: Double?
    public let levelTiers: [String]?
    public let visibility: String
    public let courtId: String?
    public let locationName: String?
    public let locationNote: String?
    public let timezone: String
    public let startDate: String
    public let startTime: String
    public let durationMinutes: Int
    public let slotsPerDay: Int
    public let repeatWeekdays: [Int]?
    public let repeatEveryWeeks: Int
    public let endDate: String?
    public let status: String
}

public struct Client: Decodable, Sendable, Equatable, Identifiable {
    public let playerId: String
    public let playerName: String
    public let junior: Bool
    public let contactName: String
    public let status: String
    public let notes: String?
    public let upcoming: Int
    public let lastSessionAt: Date?
    public let owedCents: Int
    public var id: String { playerId }
}

public struct Invite: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let email: String?
    public let phone: String?
    public let subject: String
    public let message: String
}

public struct ImportResult: Decodable, Sendable, Equatable {
    public struct Failure: Decodable, Sendable, Equatable {
        public let name: String
        public let reason: String
    }

    public let added: Int
    public let duplicates: Int
    public let failed: [Failure]
    public let skipped: [String]
}

public struct Court: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let address: String?
    public let notes: String?
    public let bookingUrl: String?
    public let bookingNote: String?
}

public struct MoneySummary: Decodable, Sendable, Equatable {
    public struct Owed: Decodable, Sendable, Equatable, Identifiable {
        public let bookingId: String
        public let sessionId: String
        public let playerName: String
        public let sessionTitle: String
        public let startsAt: Date
        public let amountCents: Int
        public let payMethod: PayMethod?
        public let paymentStatus: String
        public let lastRemindedAt: Date?
        public let remindersSent: Int?
        public let canRemind: Bool?
        public let canPayByCard: Bool?
        public let sentClaim: SentClaim?
        public let actions: OwedActions
        public var id: String { bookingId }
    }

    public let collectedCents: Int
    public let refundedCents: Int
    public let feesCents: Int
    public let owedCents: Int
    public let owed: [Owed]
    public let recent: [PaymentRecord]
    public let owedEvents: [OwedRegistration]?
    public let toRefund: [ToRefund]
    public let refundedDirectCents: Int

    public struct ToRefund: Decodable, Sendable, Equatable, Identifiable {
        public let bookingId: String?
        public let registrationId: String?
        public let playerName: String
        public let title: String
        public let amountCents: Int
        public let method: PayMethod
        public let reasons: [String]
        public let since: Date
        public let confirm: String
        public var id: String { bookingId ?? registrationId ?? "\(playerName)\(title)" }
    }

    public struct OwedRegistration: Decodable, Sendable, Equatable, Identifiable {
        public let registrationId: String
        public let eventId: String
        public let playerName: String
        public let eventTitle: String
        public let firstDay: String
        public let amountCents: Int
        public let lastRemindedAt: Date?
        public let remindersSent: Int?
        public let canRemind: Bool?
        public let sentClaim: SentClaim?
        public let actions: OwedActions
        public var id: String { registrationId }
    }
}

public struct PaymentRecord: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let purpose: String
    public let status: String
    public let amountCents: Int
    public let processingFeeCents: Int
    public let totalCents: Int
    public let refundedCents: Int
    public let processingFeeRefundedCents: Int
    public let createdAt: Date
    public let payerName: String?
    public let providerName: String?
}

public struct MyPayments: Decodable, Sendable, Equatable {
    public struct Card: Decodable, Sendable, Equatable {
        public let brand: String?
        public let last4: String
    }

    public let payments: [PaymentRecord]
    public let card: Card?
}

public struct PlanInfo: Decodable, Sendable, Equatable {
    public struct Plan: Decodable, Sendable, Equatable {
        public let label: String
        public let monthlyCents: Int
        public let feeBps: Int
        public let summary: String
    }

    public struct Plans: Decodable, Sendable, Equatable {
        public let free: Plan
        public let pro: Plan
    }

    public let current: String
    public let plans: Plans
}

public struct OwnPackage: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let credits: Int
    public let priceCents: Int
    public let validDays: Int?
    public let kinds: [String]
    public let active: Bool
}

public struct SoldPackage: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let creditsTotal: Int
    public let creditsUsed: Int
}

public struct AccountDetails: Decodable, Sendable, Equatable {
    public let displayName: String
    public let email: String?
    public let phone: String?
    public let notifyEmail: Bool
    public let notifySms: Bool
    public let notifyPush: Bool
}

public struct HostedLink: Decodable, Sendable, Equatable {
    public let url: URL
}

public struct Notified: Decodable, Sendable, Equatable {
    public let notified: Int?
}

public struct DayCancelled: Decodable, Sendable, Equatable {
    public let cancelled: Int
    public let notified: Int
}

public struct PlayersAdded: Decodable, Sendable, Equatable {
    public struct Result: Decodable, Sendable, Equatable {
        public let sessionId: String
        public let status: String
    }

    public let added: Int
    public let results: [Result]
}

public struct OfferingSaved: Decodable, Sendable, Equatable {
    public struct EventOverlap: Decodable, Sendable, Equatable {
        public let eventId: String
        public let title: String
        public let date: String
    }
    public let offering: Offering
    public let keptWithBookings: Int?
    public let eventOverlaps: [EventOverlap]?
}

public struct SeriesStopped: Decodable, Sendable, Equatable {
    public let keptWithBookings: Int
}

public struct RemindInput: Encodable, Sendable {
    public let bookingId: String?
    public let registrationId: String?
    public init(bookingId: String) { self.bookingId = bookingId; self.registrationId = nil }
    public init(registrationId: String) { self.bookingId = nil; self.registrationId = registrationId }
}

public struct Reminded: Decodable, Sendable, Equatable {
    public let remindedAt: Date
    public let nextAllowedAt: Date
}

extension Command where Input == RemindInput, Output == Reminded {
    public static var moneyRemind: Self { .init("money.remind") }
}
