import Foundation

public struct ProviderSettings: Decodable, Sendable, Equatable {
    public let weeklyCardText: String?
    public struct DefaultStart: Decodable, Sendable, Equatable, Hashable {
        public let date: String
        public let time: String
        public init(date: String, time: String) { self.date = date; self.time = time }
    }

    public let defaultStart: DefaultStart?
    public let id: String
    public let slug: String
    public let displayName: String
    public let offersCoaching: Bool
    public let offersHitting: Bool
    public let roleLabel: String?
    public let headline: String?
    public let bio: String?
    public let homeArea: String?
    public let timezone: String
    public let ratePrivateCents: Int?
    public let rateJuniorPrivateCents: Int?
    public let rateSemiPrivateCents: Int?
    public let rateGroupCents: Int?
    public let rateHittingCents: Int?
    public let groupCapacity: Int?
    public let privateMinutes: Int?
    public let hittingMinutes: Int?
    public let cancelWindowHours: Int
    public let lateCancelFeePct: Int
    public let noShowFeePct: Int
    public let listed: Bool
    public let chargesEnabled: Bool
    public let payoutsEnabled: Bool
    public let stripeAccountId: String?
    public let safetyStatus: String
    public let payHow: PayHow
    public let showCredentials: Bool?
    public let showUpcoming: Bool?

    public func rate(for kind: String) -> Int? {
        switch kind {
        case "private": ratePrivateCents
        case "junior_private": rateJuniorPrivateCents
        case "semi_private": rateSemiPrivateCents
        case "group": rateGroupCents
        case "hitting": rateHittingCents
        default: nil
        }
    }
}

public struct RosterEntry: Decodable, Sendable, Equatable, Identifiable {
    public let bookingId: String
    public let registrationId: String?
    public let playerId: String?
    public let playerName: String
    public let photoUrl: String?
    public let junior: Bool
    public let contactName: String?
    public let whoText: String?
    public let noShowConfirm: String?
    public let removeConfirm: String?
    public let cancelConfirm: String?
    public let ratings: [Rating]?
    public let tier: String?
    public let status: String
    public let payMethod: PayMethod?
    public let paymentStatus: String
    public let priceCents: Int
    public let owedCents: Int?
    public let gotItCents: Int?
    public let seenCents: Int?
    public let reported: Bool?
    public let lastRemindedAt: Date?
    public let remindedText: String?
    public let canRemind: Bool?
    public let change: String?
    public let actions: RosterActions?
    public let paymentText: String?
    public let markPaidConfirm: String?
    public let markPaidMethods: [PayMethod]?
    public let markPaidMethod: PayMethod?
    public let markPaidLabel: String?
    public let paidFix: PaidFix?
    public let admitLabel: String?
    public let admitConfirm: String?
    public let sentClaim: SentClaim?
    public let refundDirect: RefundDirect?
    public let refundSent: RefundSent?
    public let state: String?
    public let paid: String?
    public let position: Int?
    public let heldUntil: Date?
    public let spotOffered: Bool?
    public let admitPreview: WaitlistClassPlayer.AdmitPreview?
    public let version: String?
    public let ifAbsent: RosterIfAbsent?
    public let allowed: [String]?
    public var id: String { bookingId }
    public var pastOpenText: String { VamoFormat.pastOpen(reported: sentClaim != nil || reported == true, cents: gotItCents) }
}

public struct RosterIfAbsent: Decodable, Sendable, Equatable {
    public let text: String
    public let back: JSONValue?
}

public struct RosterActions: Decodable, Sendable, Equatable {
    public let admit: Bool?
    public let markPaid: Bool
    public let waive: Bool
    public let remind: Bool
    public let remove: Bool
    public let approve: Bool
    public let decline: Bool
    public let attendance: Bool
    public let refundSent: Bool
}

extension RosterEntry {
    public init(eventRegistration row: RegistrationRow) {
        self.bookingId = "evt:\(row.registrationId)"
        self.registrationId = row.registrationId
        self.playerId = row.playerId
        self.playerName = row.playerName
        self.photoUrl = nil
        self.junior = row.junior
        self.contactName = row.junior ? row.bookerName : nil
        self.whoText = row.whoText
        self.noShowConfirm = nil
        self.removeConfirm = nil
        self.cancelConfirm = nil
        self.ratings = row.ratings
        self.tier = row.tier
        self.status = row.status
        self.payMethod = row.payMethod
        self.paymentStatus = row.paymentStatus
        self.priceCents = row.priceCents
        self.owedCents = row.owedCents
        self.gotItCents = row.gotItCents
        self.seenCents = row.seenCents
        self.reported = row.sentClaim != nil
        self.lastRemindedAt = row.lastRemindedAt
        self.remindedText = row.remindedText
        self.canRemind = nil
        self.change = nil
        self.actions = RosterActions(admit: row.actions.admit, markPaid: row.actions.markPaid, waive: row.actions.waive, remind: row.actions.remind, remove: row.actions.remove, approve: false, decline: false, attendance: row.actions.attendance, refundSent: row.actions.refundSent)
        self.paymentText = row.paymentText
        self.markPaidConfirm = row.markPaidConfirm
        self.markPaidMethods = row.markPaidMethods
        self.markPaidMethod = row.markPaidMethod
        self.markPaidLabel = nil
        self.paidFix = row.paidFix
        self.admitLabel = row.admitLabel
        self.admitConfirm = row.admitConfirm
        self.sentClaim = nil
        self.refundDirect = nil
        self.refundSent = nil
        self.state = nil
        self.paid = nil
        self.position = nil
        self.heldUntil = nil
        self.spotOffered = row.status == "invited" && row.waitlistedAt != nil
        self.admitPreview = nil
        self.version = nil
        self.ifAbsent = nil
        self.allowed = nil
    }
}

public struct Offering: Decodable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let kind: String
    public let title: String
    public let label: String?
    public let upcoming: [SessionView]?
    public let upcomingTitle: String?
    public struct Gap: Decodable, Sendable, Equatable, Hashable {
        public let startsAt: Date
        public let text: String
        public let date: String?
        public let addBackLabel: String?
    }
    public let gaps: [Gap]?
    public struct EmptyDates: Decodable, Sendable, Equatable, Hashable {
        public let count: Int
        public let label: String
        public let confirm: String
    }
    public let emptyDates: EmptyDates?
    public let statusText: String?
    public let inviteText: String?
    public let description: String?
    public let discipline: String?
    public let audience: String
    public let ageMin: Int?
    public let ageMax: Int?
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

public enum NextSession: Sendable, Equatable {
    case notSent
    case noUpcoming
    case at(Date)
}

public struct ClientGroup: Decodable, Sendable, Equatable, Identifiable {
    public let offeringId: String
    public let title: String
    public let kind: String?
    public var id: String { offeringId }
}

public struct Client: Decodable, Sendable, Equatable, Identifiable {
    public let playerId: String
    public let playerName: String
    public let photoUrl: String?
    public let junior: Bool
    public let age: Int?
    public let upcomingText: String?
    public let contactName: String
    public let contactUsername: String?
    public let contactUserId: String?
    public let ratingText: String?
    public let area: String?
    public let ntrp: Double?
    public let utr: Double?
    public let roleLabel: String?
    public let whoText: String?
    public let status: String
    public let notes: String?
    public let upcoming: Int
    public let lastSessionAt: Date?
    public let lastEndedAt: Date?
    public let nextSession: NextSession
    public let owedCents: Int
    public let groups: [ClientGroup]?
    public let kinds: [String]?
    public var id: String { playerId }

    private enum CodingKeys: String, CodingKey {
        case playerId, playerName, photoUrl, junior, age, upcomingText, contactName, contactUsername, contactUserId, ratingText, area, ntrp, utr, roleLabel, whoText
        case status, notes, upcoming, lastSessionAt, lastEndedAt, nextSessionAt, owedCents, groups, kinds
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        playerId = try c.decode(String.self, forKey: .playerId)
        playerName = try c.decode(String.self, forKey: .playerName)
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
        junior = try c.decode(Bool.self, forKey: .junior)
        age = try c.decodeIfPresent(Int.self, forKey: .age)
        upcomingText = try c.decodeIfPresent(String.self, forKey: .upcomingText)
        contactName = try c.decode(String.self, forKey: .contactName)
        contactUsername = try c.decodeIfPresent(String.self, forKey: .contactUsername)
        contactUserId = try c.decodeIfPresent(String.self, forKey: .contactUserId)
        ratingText = try c.decodeIfPresent(String.self, forKey: .ratingText)
        area = try c.decodeIfPresent(String.self, forKey: .area)
        ntrp = PlayerPickerModel.decodeNtrp(c, forKey: .ntrp)
        utr = PlayerPickerModel.decodeNtrp(c, forKey: .utr)
        roleLabel = try c.decodeIfPresent(String.self, forKey: .roleLabel)
        whoText = try c.decodeIfPresent(String.self, forKey: .whoText)
        status = try c.decode(String.self, forKey: .status)
        notes = try c.decodeIfPresent(String.self, forKey: .notes)
        upcoming = try c.decode(Int.self, forKey: .upcoming)
        lastSessionAt = try c.decodeIfPresent(Date.self, forKey: .lastSessionAt)
        lastEndedAt = try c.decodeIfPresent(Date.self, forKey: .lastEndedAt)
        if c.contains(.nextSessionAt) {
            nextSession = try c.decodeNil(forKey: .nextSessionAt) ? .noUpcoming : .at(try c.decode(Date.self, forKey: .nextSessionAt))
        } else {
            nextSession = .notSent
        }
        owedCents = try c.decode(Int.self, forKey: .owedCents)
        groups = try c.decodeIfPresent([ClientGroup].self, forKey: .groups)
        kinds = try c.decodeIfPresent([String].self, forKey: .kinds)
    }
}

public struct Invite: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let email: String?
    public let phone: String?
    public let phoneText: String?
    public let subject: String
    public let message: String
    public let createdAt: Date?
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
    public let active: Bool?
    public let latitude: Double?
    public let longitude: Double?
    public let placeId: String?
    public let sortOrder: Int?
}

public struct MoneySummary: Decodable, Sendable, Equatable {
    public struct Owed: Decodable, Sendable, Equatable, Identifiable {
        public let playerId: String?
        public let student: Bool?
        public let bookingId: String
        public let sessionId: String
        public let playerName: String
        public let sessionTitle: String
        public let startsAt: Date
        public let amountCents: Int
        public let payMethod: PayMethod?
        public let paymentStatus: String
        public let lastRemindedAt: Date?
        public let remindedText: String?
        public let whoText: String?
        public let markPaidConfirm: String?
        public let markPaidMethods: [PayMethod]?
        public let markPaidMethod: PayMethod?
        public let markPaidLabel: String?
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
    public let feeLabel: String?
    public let owedCents: Int
    public let owed: [Owed]
    public let recent: [PaymentRecord]
    public let owedEvents: [OwedRegistration]?
    public let toRefund: [ToRefund]
    public let rows: [MoneyRow]?
    public let paidOutsideCents: Int?
    public let notPaidPlayers: Int
    public let notPaidTodo: String?
    public let notPaidTitle: String
    public struct ComingUp: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let playerId: String?
            public let student: Bool?
            public struct Actions: Decodable, Sendable, Equatable {
                public let markPaid: Bool?
            }
            public let bookingId: String
            public let sessionId: String
            public let whoText: String
            public let sessionTitle: String
            public let startsAt: Date
            public let amountCents: Int
            public let payMethod: PayMethod?
            public let methodText: String?
            public let markPaidConfirm: String?
            public let markPaidMethods: [PayMethod]?
            public let markPaidMethod: PayMethod?
            public let markPaidLabel: String?
            public let actions: Actions?
            public var id: String { bookingId }
        }
        public let title: String
        public let amountCents: Int
        public let rows: [Row]
    }
    public let comingUp: ComingUp?
    public struct Claims: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let playerId: String?
            public let student: Bool?
            public let orderId: String?
            public let bookingId: String?
            public let registrationId: String?
            public let sessionId: String?
            public let eventId: String?
            public let playerName: String
            public let payerName: String?
            public let whoText: String
            public let title: String
            public let whenText: String
            public let text: String
            public let amountCents: Int
            public let markPaidConfirm: String?
            public let markPaidMethods: [PayMethod]?
            public let markPaidMethod: PayMethod?
            public let markPaidLabel: String?
            public var id: String { orderId ?? bookingId ?? registrationId ?? text }
        }
        public let title: String
        public let rows: [Row]
    }
    public let claims: Claims?
    public struct ClaimChecks: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let id: String
            public let bookingId: String?
            public let registrationId: String?
            public let sharedOrder: Bool?
            public let text: String
            public let yesLabel: String
        }
        public let title: String
        public let rows: [Row]
    }
    public let claimChecks: ClaimChecks?

    public struct ToRefund: Decodable, Sendable, Equatable, Identifiable {
        public let playerId: String?
        public let student: Bool?
        public let bookingId: String?
        public let registrationId: String?
        public let playerName: String
        public let title: String
        public let amountCents: Int
        public let method: PayMethod
        public let reasons: [String]
        public let reasonText: String?
        public let payerName: String?
        public let since: Date
        public let confirm: String
        public var id: String { bookingId ?? registrationId ?? "\(playerName)\(title)" }
    }

    public struct OwedRegistration: Decodable, Sendable, Equatable, Identifiable {
        public let playerId: String?
        public let student: Bool?
        public let registrationId: String
        public let eventId: String
        public let playerName: String
        public let eventTitle: String
        public let firstDay: String
        public let payMethod: PayMethod?
        public let methodText: String?
        public let amountCents: Int
        public let lastRemindedAt: Date?
        public let remindedText: String?
        public let whoText: String?
        public let markPaidConfirm: String?
        public let markPaidMethods: [PayMethod]?
        public let markPaidMethod: PayMethod?
        public let markPaidLabel: String?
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
    public struct Receipt: Decodable, Sendable, Equatable, Identifiable {
        public let id: String
        public let paidAt: Date
        public let title: String
        public let amountText: String
        public let how: String?
        public let providerName: String?
        public let refundedText: String?
        public let link: String
    }

    public let receipts: [Receipt]?
    public let payments: [PaymentRecord]
}

public struct PaymentsQuery: Encodable, Sendable {
    public let cursor: String?
    public init(cursor: String? = nil) { self.cursor = cursor }
}

public struct PaymentsPage: Decodable, Sendable {
    public let receipts: [MyPayments.Receipt]?
    public let payments: [PaymentRecord]
    public let nextCursor: String?
    public let cardSaved: Bool?
}

public struct PaymentMethodsManageReply: Decodable, Sendable, Equatable {
    public let url: String
    public let saved: Bool
}

extension Call where Input == NoInput, Output == PaymentMethodsManageReply { public static var managePaymentMethods: Self { .init(.managePaymentMethods) } }

extension Call where Input == PaymentsQuery, Output == PaymentsPage { public static var listPayments: Self { .init(.listPayments) } }

public struct PayoutStatus: Decodable, Sendable, Equatable {
    public let chargesEnabled: Bool
    public let payoutsEnabled: Bool
    public let bankLast4: String?
    public let bankName: String?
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
    public let durationMinutes: Int?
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
    public let phoneText: String?
    public let notifyEmail: Bool
    public let notifySms: Bool
    public let notifyPush: Bool
    public let username: String
    public let findVisibility: FindVisibility
    public let city: String?
    public let photoUrl: String?
    public let showNameInNewGroups: Bool?
    public let aboutMe: String?
}

extension AccountDetails {
    public func replacing(findVisibility: FindVisibility) -> AccountDetails {
        AccountDetails(displayName: displayName, email: email, phone: phone, phoneText: phoneText, notifyEmail: notifyEmail, notifySms: notifySms,
                       notifyPush: notifyPush, username: username, findVisibility: findVisibility, city: city, photoUrl: photoUrl,
                       showNameInNewGroups: showNameInNewGroups, aboutMe: aboutMe)
    }
}

public enum FindVisibility: String, Codable, Sendable, CaseIterable {
    case everyone, connections, none
}

public struct HostedLink: Decodable, Sendable, Equatable {
    public let url: URL
}

public struct DayCancelPreview: Decodable, Sendable, Equatable {
    public struct Item: Decodable, Sendable, Equatable {
        public let kind: String
        public let title: String
        public let timeText: String
        public let namesText: String
    }
    public struct DirectRefund: Decodable, Sendable, Equatable {
        public let name: String
        public let method: PayMethod
        public let amountText: String
    }
    public struct Lesson: Decodable, Sendable, Equatable {
        public let title: String
        public let timeText: String
    }
    public struct CardRefunds: Decodable, Sendable, Equatable {
        public let count: Int
    }
    public let dayText: String
    public let lessons: Int
    public let campDays: Int
    public let items: [Item]
    public let directRefunds: [DirectRefund]
    public let text: String
    public let dateShort: String?
    public let dayLessons: [Lesson]?
    public let told: Int?
    public let toldNames: [String]?
    public let names: [String]?
    public let cardRefunds: CardRefunds?
    public let cardCount: Int?
    public let directCount: Int?
    public let unpaidNames: [String]?
    public let version: String?
    public let question: CoachCancelPreview?
    public let sessionsText: String?

    private enum Keys: String, CodingKey {
        case dayText, lessons, campDays, items, directRefunds, text, dateShort, dayLessons,
             told, toldNames, names, cardRefunds, cardCount, directCount, unpaidNames, version, question, sessionsText
    }

    public init(dayText: String, lessons: Int, campDays: Int, items: [Item], directRefunds: [DirectRefund], text: String,
                dateShort: String?, dayLessons: [Lesson]?, told: Int?, toldNames: [String]?, names: [String]?,
                cardRefunds: CardRefunds?, cardCount: Int?, directCount: Int?, unpaidNames: [String]?, version: String? = nil,
                question: CoachCancelPreview? = nil, sessionsText: String? = nil) {
        self.dayText = dayText
        self.lessons = lessons
        self.campDays = campDays
        self.items = items
        self.directRefunds = directRefunds
        self.text = text
        self.dateShort = dateShort
        self.dayLessons = dayLessons
        self.told = told
        self.toldNames = toldNames
        self.names = names
        self.cardRefunds = cardRefunds
        self.cardCount = cardCount
        self.directCount = directCount
        self.unpaidNames = unpaidNames
        self.version = version
        self.question = question
        self.sessionsText = sessionsText
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        dayText = (try? c.decodeIfPresent(String.self, forKey: .dayText)) ?? ""
        let count = (try? c.decodeIfPresent(Int.self, forKey: .lessons)) ?? nil
        let lines = (try? c.decodeIfPresent([Lesson].self, forKey: .lessons)) ?? nil
            ?? (try? c.decodeIfPresent([Lesson].self, forKey: .dayLessons)) ?? nil
        lessons = count ?? lines?.count ?? 0
        dayLessons = lines
        campDays = (try? c.decodeIfPresent(Int.self, forKey: .campDays)) ?? 0
        items = (try? c.decodeIfPresent([Item].self, forKey: .items)) ?? []
        directRefunds = (try? c.decodeIfPresent([DirectRefund].self, forKey: .directRefunds)) ?? []
        text = (try? c.decodeIfPresent(String.self, forKey: .text)) ?? ""
        dateShort = (try? c.decodeIfPresent(String.self, forKey: .dateShort)) ?? nil
        told = (try? c.decodeIfPresent(Int.self, forKey: .told)) ?? nil
        toldNames = (try? c.decodeIfPresent([String].self, forKey: .toldNames)) ?? nil
        names = (try? c.decodeIfPresent([String].self, forKey: .names)) ?? nil
        cardRefunds = (try? c.decodeIfPresent(CardRefunds.self, forKey: .cardRefunds)) ?? nil
        cardCount = (try? c.decodeIfPresent(Int.self, forKey: .cardCount)) ?? nil
        directCount = (try? c.decodeIfPresent(Int.self, forKey: .directCount)) ?? nil
        unpaidNames = (try? c.decodeIfPresent([String].self, forKey: .unpaidNames)) ?? nil
        version = (try? c.decodeIfPresent(String.self, forKey: .version)) ?? nil
        question = try? c.decodeIfPresent(CoachCancelPreview.self, forKey: .question)
        sessionsText = (try? c.decodeIfPresent(String.self, forKey: .sessionsText)) ?? nil
    }
}

public struct DayCancelDone: Decodable, Sendable, Equatable {
    public let message: String?
}

public struct Answered: Decodable, Sendable, Equatable {
    public let message: String?
}

public struct MovePreview: Decodable, Sendable, Equatable {
    public struct Affected: Decodable, Sendable, Equatable {
        public let bookingId: String
    }

    public let affected: [Affected]
    public let paidByCard: [String]?
    public let text: String
}

public struct Notified: Decodable, Sendable, Equatable {
    public let notified: Int?
    public let message: String?
    public let limitSave: CapacitySaved?
}

public struct DayCancelled: Decodable, Sendable, Equatable {
    public let cancelled: Int
    public let notified: Int
    public let message: String?
}

public struct PlayersAdded: Decodable, Sendable, Equatable {
    public struct Result: Decodable, Sendable, Equatable {
        public let sessionId: String
        public let status: String
        public let bookingId: String?
        public let startsAt: String?
        public let priceCents: Int?
        public let reason: String?
        public let message: String?

        private enum Keys: String, CodingKey { case sessionId, status, bookingId, startsAt, priceCents, reason, message }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            sessionId = try c.decode(String.self, forKey: .sessionId)
            status = try c.decode(String.self, forKey: .status)
            bookingId = (try? c.decodeIfPresent(String.self, forKey: .bookingId)) ?? nil
            startsAt = (try? c.decodeIfPresent(String.self, forKey: .startsAt)) ?? nil
            priceCents = (try? c.decodeIfPresent(Int.self, forKey: .priceCents)) ?? nil
            reason = (try? c.decodeIfPresent(String.self, forKey: .reason)) ?? nil
            message = (try? c.decodeIfPresent(String.self, forKey: .message)) ?? nil
        }
    }

    public let added: Int
    public let results: [Result]
    public let message: String?
}

public struct OfferingSaved: Decodable, Sendable, Equatable {
    public struct EventOverlap: Decodable, Sendable, Equatable {
        public let eventId: String
        public let title: String
        public let date: String
    }
    public struct CreatedBooking: Decodable, Sendable, Equatable {
        public let id: String
        public let status: String
    }
    public let offering: Offering
    public let keptWithBookings: Int?
    public let eventOverlaps: [EventOverlap]?
    public struct OnlyFor: Decodable, Sendable, Equatable {
        public let playerId: String?
        public let name: String
        public let text: String
        public let phoneText: String?
        public let bookerName: String?
    }
    public let sessionId: String?
    public let booking: CreatedBooking?
    public let booked: Int?
    public let onlyFor: OnlyFor?
    public let notice: String?
    public let message: String?
}

public struct SeriesStopped: Decodable, Sendable, Equatable {
    public let keptWithBookings: Int
    public let cancelledCount: Int?
    public let message: String?
    public let goTo: String?
}

public struct RemindInput: Encodable, Sendable {
    public let bookingId: String?
    public let registrationId: String?
    public init(bookingId: String) { self.bookingId = bookingId; self.registrationId = nil }
    public init(registrationId: String) { self.bookingId = nil; self.registrationId = registrationId }
}

public struct Reminded: Decodable, Sendable, Equatable {
    public let remindedAt: Date
    public let nextAllowedAt: Date?
}

public struct RemovePreviewRefund: Decodable, Sendable, Equatable {
    public let way: String
    public let method: PayMethod?
    public let priceCents: Int
    public let cardFeeCents: Int
    public let totalCents: Int
}

public struct RemovePreview: Decodable, Sendable, Equatable {
    public let version: String
    public let reasonNeeded: Bool
    public let playerName: String
    public let sessionTitle: String
    public let startsAt: Date
    public let refund: RemovePreviewRefund
    public let offeredName: String?
}

extension Call where Input == BookingCardInput, Output == RemovePreview { public static var removeBookingPreview: Self { .init(.removeBookingPreview) } }

extension Call where Input == RemindInput, Output == Reminded { public static var remindToPay: Self { .init(.remindToPay) } }
