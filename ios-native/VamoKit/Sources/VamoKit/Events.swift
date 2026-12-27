import Foundation

public struct EventLevelLimit: Codable, Sendable, Equatable, Hashable {
    public let system: String?
    public let min: Double?
    public let max: Double?
    public let tiers: [String]?
    public let requireLinkedRating: Bool?

    public var label: String? { VamoFormat.levelLimitLabel(system: system, min: min, max: max, tiers: tiers) }
}

public struct EventHostName: Codable, Sendable, Equatable, Hashable {
    public let name: String
    public let slug: String?
}

public struct EventCard: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let kind: String
    public let status: String
    public let title: String
    public let hosts: [EventHostName]
    public let timezone: String
    public let startDate: String?
    public let endDate: String?
    public let daysLabel: String?
    public let firstStartsAt: Date?
    public let dayCount: Int
    public let locationName: String?
    public let audience: String
    public let ageMin: Int?
    public let ageMax: Int?
    public let levels: [EventLevelLimit]
    public let methods: [PayMethod]
    public let priceFromCents: Int
    public let spotsLeft: Int?
    public let spotsText: String?
    public let full: Bool
    public let waitlistOpen: Bool
    public let signupDeadline: Date?
    public let open: Bool
    public let role: String?
    public let invitedBy: String?
    public let powersText: String?
}

public struct DayMovedFrom: Codable, Sendable, Equatable, Hashable {
    public let startsAt: Date
    public let endsAt: Date
    public let place: String?
}

public struct EventDayView: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let date: String
    public let startsAt: Date
    public let endsAt: Date
    public let status: String
    public let cancelReason: String?
    public let seatsTaken: Int
    public let canCancel: Bool
    public let plan: String?
    public let planSkills: [String]?
    public let planNote: String?
    public let movedByCoach: Bool?
    public let movedFrom: DayMovedFrom?
    public let sessionLabel: String?

    public var cancelledLine: String? {
        guard let reason = cancelReason, !reason.isEmpty else { return nil }
        return "Cancelled because of \(reason.prefix(1).lowercased())\(reason.dropFirst())."
    }
}

public enum EventSpots {
    public static func unlimited(eventCapacity: Int?, groupCapacity: Int?) -> Bool {
        eventCapacity == nil && groupCapacity == nil
    }
    public static func withoutSeats(_ line: String) -> String {
        var parts = line.components(separatedBy: " · ")
        if parts.count > 1 { parts.removeLast() }
        return parts.joined(separator: " · ")
    }
}

public struct EventOptionView: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let label: String
    public let daysText: String?
    public let seatsText: String?
    public let summary: String?
    public let line: String?
    public let publicLine: String?
    public let priceCents: Int
    public let earlyPriceCents: Int?
    public let earlyUntil: String?
    public let currentPriceCents: Int
    public let priceText: String
    public let capacity: Int
    public let groupCapacity: Int?
    public let dayIds: [String]
    public let seatsLeft: Int
    public let waitlistCount: Int
    public let full: Bool
    public let division: DivisionView?
    public let payOptions: [PayOption]?
}

public struct EventView: Codable, Sendable, Equatable, Hashable {
    public struct Refund: Codable, Sendable, Equatable, Hashable {
        public let fullRefundDaysBefore: Int
        public let lateRefundPct: Int
    }

    public let id: String
    public let kind: String
    public let status: String
    public let title: String
    public let description: String?
    public let audience: String
    public let timezone: String
    public let courtId: String?
    public let locationName: String?
    public let locationAddress: String?
    public let locationNote: String?
    public let bring: String?
    public let methods: [PayMethod]
    public let capacity: Int?
    public let ageMin: Int?
    public let ageMax: Int?
    public let level: EventLevelLimit?
    public let signupDeadline: Date?
    public let refund: Refund
    public let refundSummary: String
    public let listed: Bool
    public let priceFromCents: Int?
    public let cancelReason: String?
    public let startDate: String?
    public let endDate: String?
    public let daysLabel: String?
    public let pricing: Pricing?

    public struct Pricing: Codable, Sendable, Equatable, Hashable {
        public let mode: String
        public let pricePerDayCents: Int?
    }
}

public struct EventHostView: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let hostId: String
    public let userId: String?
    public let name: String
    public let slug: String?
    public let role: String
    public let status: String
    public var id: String { hostId }
}

public struct EventPermissions: Codable, Sendable, Equatable, Hashable {
    public let canViewSignups: Bool
    public let canEditEvent: Bool
    public let canEditWaiver: Bool
    public let canPublish: Bool
    public let canCancel: Bool
    public let canDelete: Bool
    public let canManageHosts: Bool
    public let canManageMoney: Bool
    public let canMove: Bool
    public let canWithdraw: Bool
    public let canAttendance: Bool
    public let canMessage: Bool
    public let canExport: Bool
    public let canRunDraw: Bool?
    public let canScore: Bool?
}

public struct EventWaiver: Codable, Sendable, Equatable, Hashable {
    public let id: String
    public let version: Int
    public let body: String
    public let createdAt: Date?
}

public struct EventDetail: Codable, Sendable, Equatable {
    public struct Counts: Codable, Sendable, Equatable {
        public let confirmed: Int
        public let held: Int
        public let waitlisted: Int
        public let owedCents: Int
        public let text: String?
    }

    public let event: EventView
    public let priceFromCents: Int?
    public let days: [EventDayView]
    public let options: [EventOptionView]
    public let hosts: [EventHostView]
    public let waiver: EventWaiver?
    public let myRole: String
    public let permissions: EventPermissions
    public let counts: Counts
    public let shareUrl: URL
    public let invitedBy: String?
    public let powersText: String?
}

public struct HostingList: Codable, Sendable, Equatable {
    public let items: [EventCard]
    public let invites: [EventCard]
    public let nextCursor: String?

    public init(items: [EventCard], invites: [EventCard], nextCursor: String? = nil) {
        self.items = items
        self.invites = invites
        self.nextCursor = nextCursor
    }
}

public struct EventDaySlot: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let eventId: String
    public let dayId: String
    public let kind: String
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
    public let timezone: String
    public let status: String
    public let role: String
    public let seatsTaken: Int?
    public let locationName: String?
    public var id: String { dayId }
}

public struct EventNewDefaults: Codable, Sendable, Equatable {
    public struct CampDefaults: Codable, Sendable, Equatable {
        public let startDate: String
        public let endDate: String
        public let weekdays: [Int]
        public let startTime: String
        public let endTime: String
    }

    public let timezoneText: String?
    public let camp: CampDefaults?
    public struct Choice: Codable, Sendable, Equatable, Hashable, Identifiable {
        public let value: String
        public let allowed: Bool
        public let reason: String?
        public let message: String?
        public var id: String { value }
    }

    public struct CourtChoice: Codable, Sendable, Equatable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let address: String?
    }

    public struct Limits: Codable, Sendable, Equatable {
        public let maxCapacity: Int
        public let maxOptions: Int
    }

    public let canCreate: Bool
    public let defaultCourtId: String?
    public let reason: String?
    public let message: String?
    public let audiences: [Choice]
    public let methodChoices: [MethodChoice]
    public let lastWaiverBody: String?
    public let timezone: String
    public let courts: [CourtChoice]
    public let limits: Limits
}

public struct EventEligibility: Codable, Sendable, Equatable, Hashable {
    public let optionId: String
    public let eligible: Bool
    public let waitlist: Bool
    public let reason: String?
    public let message: String?
    public let inviteOpen: Bool
    public let inviteUntil: Date?

    private enum Keys: String, CodingKey { case optionId, eligible, waitlist, reason, message, inviteOpen, inviteUntil }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        optionId = try c.decode(String.self, forKey: .optionId)
        eligible = try c.decode(Bool.self, forKey: .eligible)
        waitlist = try c.decode(Bool.self, forKey: .waitlist)
        reason = try c.decodeIfPresent(String.self, forKey: .reason)
        message = try c.decodeIfPresent(String.self, forKey: .message)
        inviteOpen = try c.decodeIfPresent(Bool.self, forKey: .inviteOpen) ?? false
        inviteUntil = try c.decodeIfPresent(Date.self, forKey: .inviteUntil)
    }
}

public struct RegistrationView: Codable, Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let eventId: String
    public let optionId: String
    public let optionLabel: String
    public let daysText: String?
    public let playerId: String?
    public let playerName: String
    public let photoUrl: String?
    public let partnerPhotoUrl: String?
    public let status: String
    public let statusLabel: String?
    public let payMethod: PayMethod?
    public let processingFeeCents: Int
    public let priceCents: Int
    public let paymentStatus: String
    public let holdExpiresAt: Date?
    public let offerExpiresAt: Date?
    public let waitlistedAt: Date?
    public let waiverVersion: Int?
    public let createdAt: Date
}

public struct DeclineInviteDay: Codable, Sendable, Equatable, Hashable {
    public let dayId: String
    public let dayLabel: String
    public let startsAt: Date
}

public struct DeclineInvitePreview: Codable, Sendable, Equatable {
    public let registrationId: String
    public let playerName: String
    public let eventTitle: String
    public let days: [DeclineInviteDay]
    public let spotsLine: String
    public let message: String
    public let version: String
}

public struct DeclinedInvite: Codable, Sendable, Equatable {
    public let registration: RegistrationView
    public let message: String
}

public enum DeclineInviteCopy {
    public static func first(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }
    public static func title(playerName: String, days: Int) -> String {
        let who = first(playerName) + "'s"
        if days <= 1 { return "Decline \(who) invite?" }
        if days == 2 { return "Decline \(who) invite for both days?" }
        return "Decline \(who) invite for all \(days) days?"
    }
    public static func dayLabels(_ labels: [String]) -> String {
        if labels.count == 2 { return labels.joined(separator: " and ") }
        if labels.count > 2 { return labels.dropLast().joined(separator: ", ") + " and " + (labels.last ?? "") }
        return labels.first ?? ""
    }
    public static func middle(eventTitle: String, labels: [String], time: String?) -> String {
        [eventTitle, dayLabels(labels), time].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
    public static func bottom(hostFirst: String, days: Int, spotsLine: String) -> String {
        if days <= 1 { return "\(hostFirst) is told, and someone else can have the spot. Nothing is charged." }
        return "\(hostFirst) is told. \(spotsLine) Nothing is charged."
    }
    public static func changed(removed: [String], now: [String], price: String?) -> String {
        "\(dayLabels(removed)) \(removed.count == 1 ? "was" : "were") cancelled. The invite is now for \(dayLabels(now))\(price.map { ", \($0)" } ?? ""). Nothing was declined."
    }
    public static func timeRange(start: Date, end: Date, timeZone: String) -> String {
        VamoFormat.hourRange(start: start, end: end, timeZone: timeZone)
            .replacingOccurrences(of: "12 PM", with: "noon")
            .replacingOccurrences(of: "12 AM", with: "midnight")
    }
}

public enum SignUpAnotherCopy {
    public static func candidates(family: [EventPublic.FamilyMember], signedUp: Set<String>, optionId: String) -> [EventPublic.FamilyMember] {
        family.filter { member in
            member.junior && !signedUp.contains(member.playerId)
                && (member.options.first { $0.optionId == optionId }.map { $0.eligible || $0.waitlist } ?? false)
        }
    }
    public static func droppedOut(registrations: [RegistrationView], playerId: String) -> Bool {
        let mine = registrations.filter { $0.playerId == playerId }
        return mine.contains { $0.status == "cancelled" || $0.status == "late_cancelled" } && !mine.contains { ["held", "confirmed", "waitlisted", "offered"].contains($0.status) }
    }
    public static func label(candidates: [EventPublic.FamilyMember], rejoin: Bool) -> String? {
        if candidates.isEmpty { return nil }
        if candidates.count == 1 && rejoin { return "Sign up \(DeclineInviteCopy.first(candidates[0].displayName))" }
        return "Sign up another child"
    }
}

public struct EventPublic: Decodable, Sendable, Equatable {
    public struct Viewer: Decodable, Sendable, Equatable {
        public let signedIn: Bool
        public let phoneVerified: Bool
        public let isHost: Bool
        public let eligible: Bool
        public let reason: String?
        public let message: String?
    }

    public struct FamilyMember: Decodable, Sendable, Equatable, Identifiable, Hashable {
        public let player: Player
        public let lastPhotoConsent: Bool?
        public let options: [EventEligibility]
        public let attend: String?
        public let attendText: String?
        public var id: String { player.id }
        public var playerId: String { player.id }
        public var displayName: String { player.displayName }
        public var junior: Bool { player.isJunior }
        public var needsRatingOrTier: Bool { player.needsRatingOrTier == true }

        private enum Keys: String, CodingKey { case lastPhotoConsent, options, attend, attendText }
        public init(from decoder: Decoder) throws {
            player = try Player(from: decoder)
            let c = try decoder.container(keyedBy: Keys.self)
            lastPhotoConsent = try c.decodeIfPresent(Bool.self, forKey: .lastPhotoConsent)
            options = try c.decode([EventEligibility].self, forKey: .options)
            attend = try c.decodeIfPresent(String.self, forKey: .attend)
            attendText = try c.decodeIfPresent(String.self, forKey: .attendText)
        }
    }

    public let event: EventView
    public let hosts: [EventHostName]
    public let days: [EventDayView]
    public let options: [EventOptionView]
    public let waiver: EventWaiver?
    public let open: Bool
    public let closedReason: String?
    public let waitlistOpen: Bool
    public let viewer: Viewer
    public let family: [FamilyMember]
    public let myRegistrations: [RegistrationView]
    public let partnerInvite: PartnerInvite?
    public let signedOutNote: String?

    public struct PartnerInvite: Decodable, Sendable, Equatable {
        public let optionId: String
        public let optionLabel: String
        public let partnerName: String
        public let valid: Bool
    }
}

public struct EventIdInput: Encodable, Sendable {
    public let eventId: String
    public let partner: String?
    public init(eventId: String, partner: String? = nil) { self.eventId = eventId; self.partner = partner }
}

public struct HostingInput: Encodable, Sendable {
    public let scope: String
    public let kind: String?
    public let cursor: String?
    public init(scope: String = "upcoming", kind: String? = nil, cursor: String? = nil) { self.scope = scope; self.kind = kind; self.cursor = cursor }
}

public struct FindEventsInput: Encodable, Sendable {
    public let kind: String?
    public let area: String?
    public let query: String?
    public init(kind: String? = nil, area: String? = nil, query: String? = nil) { self.kind = kind; self.area = area; self.query = query }
}

public struct EventInput: Encodable, Sendable {
    public struct Schedule: Encodable, Sendable, Equatable {
        public var startDate: String
        public var endDate: String
        public var weekdays: [Int]?
        public var startTime: String
        public var endTime: String
        public init(startDate: String, endDate: String, weekdays: [Int]?, startTime: String, endTime: String) {
            self.startDate = startDate; self.endDate = endDate; self.weekdays = weekdays; self.startTime = startTime; self.endTime = endTime
        }
    }

    public struct Level: Encodable, Sendable, Equatable {
        public var system: String?
        public var min: Double?
        public var max: Double?
        public var tiers: [String]?
        public var requireLinkedRating: Bool
        public init(system: String?, min: Double?, max: Double?, tiers: [String]?, requireLinkedRating: Bool = false) {
            self.system = system; self.min = min; self.max = max; self.tiers = tiers; self.requireLinkedRating = requireLinkedRating
        }
    }

    public struct Refund: Encodable, Sendable, Equatable {
        public var fullRefundDaysBefore: Int
        public var lateRefundPct: Int
        public init(fullRefundDaysBefore: Int, lateRefundPct: Int) { self.fullRefundDaysBefore = fullRefundDaysBefore; self.lateRefundPct = lateRefundPct }
    }

    public enum GroupLimit: Sendable, Equatable, ExpressibleByIntegerLiteral {
        case keep
        case unlimited
        case spots(Int)
        public init(integerLiteral value: Int) { self = .spots(value) }
    }

    public struct Option: Encodable, Sendable, Equatable {
        public var id: String?
        public var label: String
        public var priceCents: Int
        public var earlyPriceCents: Int?
        public var earlyUntil: String?
        public var dates: [String]?
        public var capacity: GroupLimit
        public var division: Division?
        public init(id: String? = nil, label: String, priceCents: Int, earlyPriceCents: Int? = nil, earlyUntil: String? = nil, dates: [String]? = nil, capacity: GroupLimit = .keep, division: Division? = nil) {
            self.id = id; self.label = label; self.priceCents = priceCents; self.earlyPriceCents = earlyPriceCents; self.earlyUntil = earlyUntil
            self.dates = dates; self.capacity = capacity; self.division = division
        }

        public static func savedCampPrice(typedCents: Int, priceFull: Bool, groupDays: Int) -> Int {
            priceFull ? typedCents : typedCents * max(1, groupDays)
        }

        public static func effectiveCampPrice(typedCents: Int, priceFull: Bool, groupDays: Int, savedCents: Int?, edited: Bool) -> Int {
            if !edited, let saved = savedCents { return saved }
            return savedCampPrice(typedCents: typedCents, priceFull: priceFull, groupDays: groupDays)
        }

        private enum Keys: String, CodingKey { case id, label, priceCents, earlyPriceCents, earlyUntil, dates, capacity, division }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Keys.self)
            try c.encodeIfPresent(id, forKey: .id)
            try c.encode(label, forKey: .label)
            try c.encode(priceCents, forKey: .priceCents)
            try c.encodeIfPresent(earlyPriceCents, forKey: .earlyPriceCents)
            try c.encodeIfPresent(earlyUntil, forKey: .earlyUntil)
            try c.encodeIfPresent(dates, forKey: .dates)
            switch capacity {
            case .keep: break
            case .unlimited: try c.encodeNil(forKey: .capacity)
            case .spots(let n): try c.encode(n, forKey: .capacity)
            }
            try c.encodeIfPresent(division, forKey: .division)
        }
    }

    public struct Division: Encodable, Sendable, Equatable {
        public var format: String
        public var gender: String
        public var ageMin: Int?
        public var ageMax: Int?
        public var level: Level?
        public init(format: String, gender: String, ageMin: Int? = nil, ageMax: Int? = nil, level: Level? = nil) {
            self.format = format; self.gender = gender; self.ageMin = ageMin; self.ageMax = ageMax; self.level = level
        }
    }

    public struct Pricing: Encodable, Sendable, Equatable {
        public var mode: String
        public var priceCents: Int
        public init(mode: String, priceCents: Int) { self.mode = mode; self.priceCents = priceCents }

        private enum Keys: String, CodingKey { case mode, priceCents, pricePerDayCents }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Keys.self)
            try c.encode(mode, forKey: .mode)
            try c.encode(priceCents, forKey: mode == "per_day" ? .pricePerDayCents : .priceCents)
        }
    }

    public var eventId: String?
    public var kind: String?
    public var title: String
    public var description: String?
    public var audience: String
    public var courtId: String?
    public var locationName: String?
    public var locationNote: String?
    public var bring: String?
    public var schedule: Schedule?
    public var methods: [PayMethod]
    public var capacity: Int
    public var ageMin: Int?
    public var ageMax: Int?
    public var level: Level?
    public var signupDeadline: String?
    public var refund: Refund
    public var listed: Bool
    public var options: [Option]
    public var waiverBody: String?
    public var pricing: Pricing?
    public var keepsPrice = false

    public init(eventId: String? = nil, kind: String? = nil, title: String, description: String?, audience: String, courtId: String?, locationName: String?,
                locationNote: String?, bring: String? = nil, schedule: Schedule?, methods: [PayMethod], capacity: Int, ageMin: Int?, ageMax: Int?, level: Level?,
                signupDeadline: String?, refund: Refund, listed: Bool, options: [Option], waiverBody: String?, pricing: Pricing? = nil, keepsPrice: Bool = false) {
        self.eventId = eventId; self.kind = kind; self.title = title; self.description = description; self.audience = audience
        self.courtId = courtId; self.locationName = locationName; self.locationNote = locationNote; self.bring = bring; self.schedule = schedule
        self.methods = methods; self.capacity = capacity; self.ageMin = ageMin; self.ageMax = ageMax; self.level = level
        self.signupDeadline = signupDeadline; self.refund = refund; self.listed = listed; self.options = options; self.waiverBody = waiverBody
        self.pricing = pricing
        self.keepsPrice = keepsPrice
    }

    private enum Keys: String, CodingKey {
        case eventId, kind, title, description, audience, courtId, locationName, locationNote, bring, schedule, methods, capacity, ageMin, ageMax, level, signupDeadline
        case refund, listed, options, waiverBody, pricing
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        let editing = eventId != nil
        func clearable<T: Encodable>(_ value: T?, _ key: Keys) throws {
            if let value { try c.encode(value, forKey: key) } else if editing { try c.encodeNil(forKey: key) }
        }
        try c.encodeIfPresent(eventId, forKey: .eventId)
        try c.encodeIfPresent(kind, forKey: .kind)
        try c.encode(title, forKey: .title)
        try clearable(description, .description)
        try c.encode(audience, forKey: .audience)
        try clearable(courtId, .courtId)
        try clearable(locationName, .locationName)
        try clearable(locationNote, .locationNote)
        try clearable(bring, .bring)
        try c.encodeIfPresent(schedule, forKey: .schedule)
        try c.encode(methods, forKey: .methods)
        try c.encode(capacity, forKey: .capacity)
        try clearable(ageMin, .ageMin)
        try clearable(ageMax, .ageMax)
        try clearable(level, .level)
        try clearable(signupDeadline, .signupDeadline)
        try c.encode(refund, forKey: .refund)
        try c.encode(listed, forKey: .listed)
        if pricing == nil && !keepsPrice { try c.encode(options, forKey: .options) }
        try c.encodeIfPresent(waiverBody, forKey: .waiverBody)
        try c.encodeIfPresent(pricing, forKey: .pricing)
    }
}

public struct InviteHostInput: Encodable, Sendable {
    public let eventId: String
    public let email: String?
    public let phone: String?
    public let userId: String?
    public init(eventId: String, email: String? = nil, phone: String? = nil, userId: String? = nil) { self.eventId = eventId; self.email = email; self.phone = phone; self.userId = userId }
}

public struct RespondHostInput: Encodable, Sendable {
    public let eventId: String
    public let accept: Bool
    public init(eventId: String, accept: Bool) { self.eventId = eventId; self.accept = accept }
}

public struct RemoveHostInput: Encodable, Sendable {
    public let eventId: String
    public let hostId: String
    public init(eventId: String, hostId: String) { self.eventId = eventId; self.hostId = hostId }
}

public struct AllowHostInput: Encodable, Sendable {
    public let eventId: String
    public let hostId: String
    public init(eventId: String, hostId: String) { self.eventId = eventId; self.hostId = hostId }
}

public struct DenyHostInput: Encodable, Sendable {
    public let eventId: String
    public let hostId: String
    public init(eventId: String, hostId: String) { self.eventId = eventId; self.hostId = hostId }
}

public struct SetWaiverInput: Encodable, Sendable {
    public let eventId: String
    public let body: String
    public init(eventId: String, body: String) { self.eventId = eventId; self.body = body }
}

public struct EventDayInput: Encodable, Sendable {
    public let eventId: String
    public let dayId: String
    public let reason: String?
    public let reasonKey: String?
    public let note: String?
    public let version: String?
    public init(eventId: String, dayId: String, reason: String? = nil, reasonKey: String? = nil, note: String? = nil, version: String? = nil) {
        self.eventId = eventId; self.dayId = dayId; self.reason = reason; self.reasonKey = reasonKey; self.note = note; self.version = version
    }
}

public struct CancelEventInput: Encodable, Sendable {
    public let eventId: String
    public let reason: String?
    public let reasonKey: String?
    public let note: String?
    public let version: String?
    public init(eventId: String, reason: String? = nil, reasonKey: String? = nil, note: String? = nil, version: String? = nil) {
        self.eventId = eventId; self.reason = reason; self.reasonKey = reasonKey; self.note = note; self.version = version
    }
}

public struct EventCancelled: Decodable, Sendable, Equatable {
    public struct DirectRefund: Decodable, Sendable, Equatable {
        public let registrationId: String
        public let playerName: String
        public let amountCents: Int
        public let method: PayMethod
    }
    public let notified: Int
    public let refundedCents: Int
    public let owedReducedCents: Int?
    public let directRefunds: [DirectRefund]
    public let summary: String
}

extension Call where Input == NoInput, Output == EventNewDefaults { public static var getEventDefaults: Self { .init(.getEventDefaults) } }
public struct UpdatePreview: Decodable, Sendable, Equatable {
    public let names: [String]
    public let text: String?
}

public struct AdmitResult: Decodable, Sendable, Equatable {
    public let message: String
}

extension Call where Input == EventInput, Output == UpdatePreview { public static var previewEventUpdate: Self { .init(.previewEventUpdate) } }
extension Call where Input == RegistrationIdInput, Output == AdmitResult { public static var admitRegistration: Self { .init(.admitRegistration) } }
extension Call where Input == EventInput, Output == EventDetail { public static var createEvent: Self { .init(.createEvent) } }
extension Call where Input == EventInput, Output == EventDetail { public static var updateEvent: Self { .init(.updateEvent) } }
extension Call where Input == EventIdInput, Output == EventDetail { public static var getHostedEvent: Self { .init(.getHostedEvent) } }
extension Call where Input == EventIdInput, Output == EventDetail { public static var publishEvent: Self { .init(.publishEvent) } }
extension Call where Input == EventIdInput, Output == Ignored { public static var leaveEvent: Self { .init(.leaveEvent) } }
extension Call where Input == EventIdInput, Output == Ignored { public static var deleteEvent: Self { .init(.deleteEvent) } }
extension Call where Input == EventIdInput, Output == EventPublic { public static var getEvent: Self { .init(.getEvent) } }
extension Call where Input == HostingInput, Output == HostingList { public static var listHostedEvents: Self { .init(.listHostedEvents) } }
extension Call where Input == SessionsListInput, Output == [EventDaySlot] { public static var listEventDays: Self { .init(.listEventDays) } }
extension Call where Input == FindEventsInput, Output == [EventCard] { public static var listEvents: Self { .init(.listEvents) } }
extension Call where Input == InviteHostInput, Output == EventHostView { public static var inviteHost: Self { .init(.inviteHost) } }
extension Call where Input == RespondHostInput, Output == Ignored { public static var answerHostInvite: Self { .init(.answerHostInvite) } }
extension Call where Input == RemoveHostInput, Output == Ignored { public static var removeHost: Self { .init(.removeHost) } }
extension Call where Input == AllowHostInput, Output == Ignored { public static var allowHost: Self { .init(.allowHost) } }
extension Call where Input == DenyHostInput, Output == Ignored { public static var denyHost: Self { .init(.denyHost) } }
extension Call where Input == SetWaiverInput, Output == Ignored { public static var setWaiver: Self { .init(.setWaiver) } }
extension Call where Input == EventDayInput, Output == EventCancelled { public static var cancelEventDay: Self { .init(.cancelEventDay) } }
extension Call where Input == CancelEventInput, Output == EventCancelled { public static var cancelEvent: Self { .init(.cancelEvent) } }
extension Call where Input == EventDayInput, Output == CampCancelPreview { public static var previewCancelEventDay: Self { .init(.previewCancelEventDay) } }
extension Call where Input == EventIdInput, Output == CampCancelPreview { public static var previewCancelEvent: Self { .init(.previewCancelEvent) } }

extension VamoFormat {
    private static let shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    public static func eventDateRange(_ start: String, _ end: String) -> String {
        let a = start.split(separator: "-").compactMap { Int($0) }, b = end.split(separator: "-").compactMap { Int($0) }
        guard a.count == 3, b.count == 3 else { return start }
        let first = "\(shortMonths[a[1] - 1]) \(a[2])"
        if a == b { return first }
        if a[0] == b[0] && a[1] == b[1] { return "\(first)–\(b[2])" }
        if a[0] == b[0] { return "\(first) – \(shortMonths[b[1] - 1]) \(b[2])" }
        return "\(first), \(a[0]) – \(shortMonths[b[1] - 1]) \(b[2]), \(b[0])"
    }

    public static func refundRuleLabel(fullRefundDaysBefore days: Int, lateRefundPct pct: Int) -> String {
        let until = days == 0 ? "Full refund until the first day" : "Full refund until \(days) day\(days == 1 ? "" : "s") before the first day"
        let then = days == 0 ? "" : pct == 0 ? ", then no refund" : ", then \(pct)% back"
        return "\(until)\(then); no refunds once it starts."
    }

    public static func ageRangeLabel(min: Int?, max: Int?) -> String? {
        switch (min, max) {
        case let (a?, b?): "Ages \(a)–\(b)"
        case let (a?, nil): "Ages \(a)+"
        case let (nil, b?): "Up to age \(b)"
        default: nil
        }
    }

    public static func priceFromLabel(cents: Int, methods: [PayMethod]) -> String {
        cents <= 0 || methods.isEmpty ? "Free" : "From \(money(cents))"
    }
}

public struct RegisterInput: Encodable, Sendable {
    public struct Waiver: Encodable, Sendable {
        public let waiverId: String
        public let signatureName: String
        public let agree: Bool
        public init(waiverId: String, signatureName: String) { self.waiverId = waiverId; self.signatureName = signatureName; self.agree = true }
    }
    public let eventId: String
    public let requestId: String
    public let method: PayMethod?
    public let photoConsent: Bool
    public let waiver: Waiver?
    public let entries: [OrderEntry]
    public init(eventId: String, requestId: String, method: PayMethod?, photoConsent: Bool, waiver: Waiver?, entries: [OrderEntry]) {
        self.eventId = eventId; self.requestId = requestId; self.method = method; self.photoConsent = photoConsent; self.waiver = waiver; self.entries = entries
    }
}

public struct Registered: Decodable, Sendable, Equatable {
    public let registrations: [RegistrationView]
    public let order: OrderSummary?
    public var registration: RegistrationView { registrations[0] }
    public let message: String?
    public let checkoutUrl: URL?
    public let manageUrl: String
}

public struct RegistrationInput: Encodable, Sendable {
    public let registrationId: String
    public let token: String?
    public let playerIds: [String]?
    public let version: String?
    public let reasonKey: String?
    public let note: String?
    public init(registrationId: String, token: String? = nil, playerIds: [String]? = nil, version: String? = nil, reasonKey: String? = nil, note: String? = nil) { self.registrationId = registrationId; self.token = token; self.playerIds = playerIds; self.version = version; self.reasonKey = reasonKey; self.note = note }
}

public struct EventsQuoteInput: Encodable, Sendable, Equatable {
    public let eventId: String
    public let optionId: String
    public let playerIds: [String]
    public init(eventId: String, optionId: String, playerIds: [String]) { self.eventId = eventId; self.optionId = optionId; self.playerIds = playerIds }
}

public struct EventQuote: Decodable, Sendable, Equatable {
    public struct Event: Decodable, Sendable, Equatable {
        public let id: String
        public let title: String
    }
    public struct Option: Decodable, Sendable, Equatable {
        public let id: String
        public let label: String
        public let priceCents: Int
    }
    public let event: Event
    public let option: Option
    public let playerCount: Int
    public let payOptions: [PayOption]
    public let suggestedMethod: PayMethod?
    public let payHow: PackPayHow?

    private enum Keys: String, CodingKey { case event, option, playerCount, payOptions, suggestedMethod, payHow }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        event = try c.decode(Event.self, forKey: .event)
        option = try c.decode(Option.self, forKey: .option)
        playerCount = (try? c.decodeIfPresent(Int.self, forKey: .playerCount)) ?? 0
        payOptions = (try? c.decodeIfPresent([PayOption].self, forKey: .payOptions)) ?? []
        suggestedMethod = (try? c.decodeIfPresent(PayMethod.self, forKey: .suggestedMethod)) ?? nil
        payHow = (try? c.decodeIfPresent(PackPayHow.self, forKey: .payHow)) ?? nil
    }
}

extension Call where Input == EventsQuoteInput, Output == EventQuote { public static var quoteEvent: Self { .init(.quoteEvent) } }

public struct RegistrationBillPart: Decodable, Sendable, Equatable, Hashable {
    public let child: String
    public let day: String
    public let dayId: String
    public let amountCents: Int
    public let lateFeeCents: Int
}

public struct RegistrationDetail: Decodable, Sendable, Equatable {
    public struct CancelTerms: Decodable, Sendable, Equatable {
        public let refundCents: Int
        public let claimBackCents: Int
        public let summary: String
        public let freeUntil: Date?
        public let lateRefundPct: Int?
    }
    public struct Headline: Decodable, Sendable, Equatable {
        public let title: String
        public let tone: String
    }
    public struct PaymentStopped: Decodable, Sendable, Equatable {
        public let reason: String?
        public let lines: [String]?
    }
    public let registration: RegistrationView
    public let order: OrderSummary?
    public let groupLine: String?
    public let ownLine: String?
    public let claimState: ClaimState?
    public let event: EventView
    public let hosts: [EventHostName]
    public let days: [EventDayView]
    public let photoConsent: Bool
    public let access: String
    public let pendingPayment: Bool
    public let refundedCents: Int
    public let paidCents: Int
    public let balanceDueCents: Int
    public let canPayBalance: Bool
    public let payByCard: PayByCard?
    public let howToPay: HowToPay?
    public let cancelTerms: CancelTerms?
    public let headline: Headline
    public let calendarUrl: String?
    public let refundDirect: RefundDirect?
    public let refundSent: RefundSent?
    public let notice: String?
    public let partnerLink: String?
    public let partnerName: String?
    public let playerPhotoUrl: String?
    public let partnerPhotoUrl: String?
    public let lookingForPartner: Bool?
    public let movedTo: MovedTo?
    public let cancelQuote: CancelQuote?
    public let paymentStopped: PaymentStopped?
    public let waitlistPosition: Int?
    public let canJoinWaitlist: Bool?
    public let parts: [RegistrationBillPart]?
    public let payFor: PayFor?

    public struct MovedTo: Decodable, Sendable, Equatable {
        public let registrationId: String
        public let optionLabel: String
    }
}

public struct MyRegistration: Decodable, Sendable, Equatable, Identifiable {
    public let registration: RegistrationView
    public let event: EventCard
    public let days: [EventDayView]
    public let nextMatch: MatchView?
    public let groupLine: String?
    public let statusText: String?
    public var id: String { registration.id }

    private enum Keys: String, CodingKey { case event, days, nextMatch, groupLine, statusText }
    public init(from decoder: Decoder) throws {
        registration = try RegistrationView(from: decoder)
        let c = try decoder.container(keyedBy: Keys.self)
        event = try c.decode(EventCard.self, forKey: .event)
        days = try c.decode([EventDayView].self, forKey: .days)
        nextMatch = try c.decodeIfPresent(MatchView.self, forKey: .nextMatch)
        groupLine = try c.decodeIfPresent(String.self, forKey: .groupLine)
        statusText = try c.decodeIfPresent(String.self, forKey: .statusText)
    }
}

public struct MineInput: Encodable, Sendable {
    public let scope: String
    public let from: String?
    public let to: String?
    public init(scope: String = "upcoming", from: String? = nil, to: String? = nil) { self.scope = scope; self.from = from; self.to = to }
}

public struct RegistrationCancelled: Decodable, Sendable, Equatable {
    public let summary: String
    public let message: String?
}

public struct RegistrationRow: Decodable, Sendable, Equatable, Identifiable {
    public struct Actions: Decodable, Sendable, Equatable {
        public let admit: Bool?
        public let markPaid: Bool
        public let waive: Bool
        public let remind: Bool
        public let remove: Bool
        public let move: Bool
        public let withdraw: Bool
        public let attendance: Bool
        public let message: Bool
        public let pair: Bool?
        public let unpair: Bool?
        public let refundSent: Bool
    }
    public struct WaiverAgreement: Decodable, Sendable, Equatable {
        public let version: Int
        public let agreedAt: Date
        public let agreedByName: String
    }
    public let registrationId: String
    public let playerId: String?
    public let playerName: String
    public let junior: Bool
    public let age: Int?
    public let ratings: [Rating]
    public let tier: String?
    public let noPhotos: Bool
    public let bookerName: String
    public let optionId: String
    public let optionLabel: String
    public let status: String
    public let payMethod: PayMethod?
    public let paymentStatus: String
    public let priceCents: Int
    public let owedCents: Int
    public let gotItCents: Int?
    public let seenCents: Int?
    public let lastRemindedAt: Date?
    public let remindedText: String?
    public let statusLabel: String?
    public let whoText: String?
    public let paymentText: String?
    public let markPaidConfirm: String?
    public let admitLabel: String?
    public let admitConfirm: String?
    public let freedText: String?
    public let markPaidMethods: [PayMethod]?
    public let markPaidMethod: PayMethod?
    public let markPaidLabel: String?
    public let paidFix: PaidFix?
    public let canRemind: Bool
    public let photoConsent: Bool
    public let waiver: WaiverAgreement?
    public let attendance: [String: String]
    public let waitlistedAt: Date?
    public let createdAt: Date
    public let actions: Actions
    public let partnerRegistrationId: String?
    public let partnerName: String?
    public let lookingForPartner: Bool?
    public let seed: Int?
    public let sentClaim: SentClaim?
    public let closed: Bool
    public let refundOptions: RefundOptions?
    public let refundDirect: RefundDirect?
    public let refundSent: RefundSent?
    public var id: String { registrationId }
}

public struct RegistrationsInput: Encodable, Sendable {
    public let eventId: String
    public let optionId: String?
    public init(eventId: String, optionId: String? = nil) { self.eventId = eventId; self.optionId = optionId }
}

public struct AttendanceRow: Decodable, Sendable, Equatable, Identifiable {
    public let registrationId: String
    public let playerName: String
    public let junior: Bool
    public let noPhotos: Bool
    public let photoUrl: String?
    public let status: String?
    public var id: String { registrationId }
}

public struct EventAttendance: Decodable, Sendable, Equatable {
    public let day: EventDayView
    public let rows: [AttendanceRow]
    public let timezone: String
}

public struct AttendanceDayInput: Encodable, Sendable {
    public let eventId: String
    public let dayId: String
    public init(eventId: String, dayId: String) { self.eventId = eventId; self.dayId = dayId }
}

public struct MarkAttendanceInput: Encodable, Sendable {
    public let registrationId: String
    public let dayId: String
    public let status: String?
    public init(registrationId: String, dayId: String, status: String?) { self.registrationId = registrationId; self.dayId = dayId; self.status = status }
}

public struct MoveTarget: Decodable, Sendable, Equatable, Identifiable {
    public let optionId: String
    public let label: String
    public let dayIds: [String]
    public let priceCents: Int
    public let seatsLeft: Int
    public let seatsText: String?
    public let allowed: Bool
    public let reason: String?
    public let message: String?
    public let refundChoice: Bool
    public let confirm: String
    public let refundOptions: RefundOptions?
    public var id: String { optionId }
}

public struct MoveTargets: Decodable, Sendable, Equatable { public let targets: [MoveTarget] }

public struct RegistrationIdInput: Encodable, Sendable {
    public let registrationId: String
    public init(registrationId: String) { self.registrationId = registrationId }
}

public struct MoveRegistrationInput: Encodable, Sendable {
    public let registrationId: String
    public let toOptionId: String
    public let refund: String?
    public init(registrationId: String, toOptionId: String, refund: String? = nil) { self.registrationId = registrationId; self.toOptionId = toOptionId; self.refund = refund }
}

public struct MoveResult: Decodable, Sendable, Equatable {
    public let registration: RegistrationRow
    public let refundedCents: Int
    public let summary: String
    public let message: String?
}

public struct RemoveRegistrationInput: Encodable, Sendable {
    public let registrationId: String
    public let refund: String
    public init(registrationId: String, refund: String) { self.registrationId = registrationId; self.refund = refund }
}

public struct RegistrationMoneyResult: Decodable, Sendable, Equatable {
    public let refundedCents: Int?
    public let balanceDueCents: Int?
    public let message: String?
}

extension Call where Input == RegisterInput, Output == Registered { public static var registerForEvent: Self { .init(.registerForEvent) } }
extension Call where Input == RegistrationInput, Output == RegistrationDetail { public static var getRegistration: Self { .init(.getRegistration) } }
extension Call where Input == RegistrationInput, Output == CheckoutLink { public static var payRegistrationBalance: Self { .init(.payRegistrationBalance) } }
extension Call where Input == RegistrationInput, Output == SpotCheckout { public static var openRegistrationCheckout: Self { .init(.openRegistrationCheckout) } }
extension Call where Input == RegistrationInput, Output == RegistrationCancelled { public static var cancelRegistration: Self { .init(.cancelRegistration) } }
extension Call where Input == RegistrationInput, Output == RegistrationView { public static var joinRegistrationWaitlist: Self { .init(.joinRegistrationWaitlist) } }
extension Call where Input == RegistrationInput, Output == DeclineInvitePreview { public static var previewDeclineRegistrationInvite: Self { .init(.previewDeclineRegistrationInvite) } }
extension Call where Input == RegistrationInput, Output == DeclinedInvite { public static var declineRegistrationInvite: Self { .init(.declineRegistrationInvite) } }

public enum SpotStop: Sendable {
    public static func ids(error: APIError, fallback: [String] = []) -> [String]? {
        if error.reason == "event_full", let found = error.detailStrings("registrationIds"), !found.isEmpty { return found }
        if error.reason == "not_payable", error.detailBool("canJoin") == true, let id = error.detail("registrationId") { return [id] }
        if error.reason == "event_full" || (error.reason == "not_payable" && error.detailBool("canJoin") == true) {
            return fallback.isEmpty ? nil : fallback
        }
        return nil
    }
}

public struct SignupDayCancelInput: Encodable, Sendable, Equatable {
    public let registrationId: String
    public let dayId: String
    public let token: String?
    public let playerIds: [String]?
    public let version: String?
    public let reasonKey: String?
    public let note: String?
    public init(registrationId: String, dayId: String, token: String? = nil, playerIds: [String]? = nil, version: String? = nil, reasonKey: String? = nil, note: String? = nil) { self.registrationId = registrationId; self.dayId = dayId; self.token = token; self.playerIds = playerIds; self.version = version; self.reasonKey = reasonKey; self.note = note }
}

public struct SignupDayCancel: Decodable, Sendable, Equatable {
    public let dayId: String
    public let dayLabel: String
    public let shareCents: Int
    public let feeKeptCents: Int
    public let refundedCents: Int
    public let priceAfterCents: Int
    public let remainingDays: Int
    public let wholeCancelled: Bool
    public let rule: String
    public let refundLine: String
    public let summary: String
    public let message: String?
    public let cancelQuote: CancelQuote?
    public let registration: RegistrationView?

    private enum Keys: String, CodingKey { case dayId, dayLabel, shareCents, feeKeptCents, refundedCents, priceAfterCents, remainingDays, wholeCancelled, rule, refundLine, summary, message, cancelQuote, registration }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        dayId = try c.decode(String.self, forKey: .dayId)
        dayLabel = try c.decode(String.self, forKey: .dayLabel)
        shareCents = (try? c.decodeIfPresent(Int.self, forKey: .shareCents)) ?? 0
        feeKeptCents = (try? c.decodeIfPresent(Int.self, forKey: .feeKeptCents)) ?? 0
        refundedCents = (try? c.decodeIfPresent(Int.self, forKey: .refundedCents)) ?? 0
        priceAfterCents = (try? c.decodeIfPresent(Int.self, forKey: .priceAfterCents)) ?? 0
        remainingDays = (try? c.decodeIfPresent(Int.self, forKey: .remainingDays)) ?? 0
        wholeCancelled = (try? c.decodeIfPresent(Bool.self, forKey: .wholeCancelled)) ?? false
        rule = (try? c.decodeIfPresent(String.self, forKey: .rule)) ?? ""
        refundLine = (try? c.decodeIfPresent(String.self, forKey: .refundLine)) ?? ""
        summary = (try? c.decodeIfPresent(String.self, forKey: .summary)) ?? ""
        message = try? c.decodeIfPresent(String.self, forKey: .message)
        cancelQuote = try? c.decodeIfPresent(CancelQuote.self, forKey: .cancelQuote)
        registration = (try? c.decodeIfPresent(RegistrationView.self, forKey: .registration)) ?? nil
    }
}

extension Call where Input == SignupDayCancelInput, Output == SignupDayCancel { public static var cancelRegistrationDay: Self { .init(.cancelRegistrationDay) } }
extension Call where Input == SignupDayCancelInput, Output == SignupDayCancel { public static var previewCancelRegistrationDay: Self { .init(.previewCancelRegistrationDay) } }

public struct DayCancelBulkInput: Encodable, Sendable, Equatable {
    public let dayId: String
    public let token: String?
    public let playerIds: [String]?
    public let version: String?
    public let reasonKey: String?
    public let note: String?
    public init(dayId: String, token: String? = nil, playerIds: [String]? = nil, version: String? = nil, reasonKey: String? = nil, note: String? = nil) { self.dayId = dayId; self.token = token; self.playerIds = playerIds; self.version = version; self.reasonKey = reasonKey; self.note = note }
}

public struct BulkDayCancelResult: Decodable, Sendable, Equatable {
    public let togetherRefundedCents: Int
    public let message: String
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        togetherRefundedCents = (try? c.decodeIfPresent(Int.self, forKey: .togetherRefundedCents)) ?? 0
        message = (try? c.decodeIfPresent(String.self, forKey: .message)) ?? ""
    }
    private enum Keys: String, CodingKey { case togetherRefundedCents, message }
}

extension Call where Input == DayCancelBulkInput, Output == BulkDayCancelResult { public static var cancelRegistrationDays: Self { .init(.cancelRegistrationDays) } }
extension Call where Input == DayCancelBulkInput, Output == CancelQuote { public static var previewCancelRegistrationDays: Self { .init(.previewCancelRegistrationDays) } }

public struct SignupCancelBulkInput: Encodable, Sendable, Equatable {
    public let eventId: String
    public let token: String?
    public let playerIds: [String]?
    public let version: String?
    public let reasonKey: String?
    public let note: String?
    public init(eventId: String, token: String? = nil, playerIds: [String]? = nil, version: String? = nil, reasonKey: String? = nil, note: String? = nil) { self.eventId = eventId; self.token = token; self.playerIds = playerIds; self.version = version; self.reasonKey = reasonKey; self.note = note }
}

public struct BulkSignupCancelResult: Decodable, Sendable, Equatable {
    public let togetherRefundedCents: Int
    public let message: String
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        togetherRefundedCents = (try? c.decodeIfPresent(Int.self, forKey: .togetherRefundedCents)) ?? 0
        message = (try? c.decodeIfPresent(String.self, forKey: .message)) ?? ""
    }
    private enum Keys: String, CodingKey { case togetherRefundedCents, message }
}

extension Call where Input == SignupCancelBulkInput, Output == BulkSignupCancelResult { public static var cancelRegistrations: Self { .init(.cancelRegistrations) } }
extension Call where Input == SignupCancelBulkInput, Output == CancelQuote { public static var previewCancelRegistrations: Self { .init(.previewCancelRegistrations) } }
extension Call where Input == MineInput, Output == [MyRegistration] { public static var listRegistrations: Self { .init(.listRegistrations) } }
extension Call where Input == RegistrationsInput, Output == [RegistrationRow] { public static var listEventRegistrations: Self { .init(.listEventRegistrations) } }
extension Call where Input == EventIdInput, Output == CSVExport { public static var exportEventRegistrations: Self { .init(.exportEventRegistrations) } }
extension Call where Input == AttendanceDayInput, Output == EventAttendance { public static var getEventAttendance: Self { .init(.getEventAttendance) } }
extension Call where Input == MarkAttendanceInput, Output == Ignored { public static var setEventAttendance: Self { .init(.setEventAttendance) } }
extension Call where Input == RegistrationIdInput, Output == MoveTargets { public static var listRegistrationMoveTargets: Self { .init(.listRegistrationMoveTargets) } }
extension Call where Input == MoveRegistrationInput, Output == MoveResult { public static var moveRegistration: Self { .init(.moveRegistration) } }
extension Call where Input == RemoveRegistrationInput, Output == RegistrationMoneyResult { public static var removeRegistration: Self { .init(.removeRegistration) } }
extension Call where Input == RegistrationIdInput, Output == Ignored { public static var withdrawRegistration: Self { .init(.withdrawRegistration) } }
extension Call where Input == RegistrationIdInput, Output == Ignored { public static var waiveRegistrationFee: Self { .init(.waiveRegistrationFee) } }

extension EventPublic: Identifiable { public var id: String { event.id } }

public struct CalendarFeed: Decodable, Sendable, Equatable {
    public let httpsUrl: URL
    public let webcalUrl: URL
    public let googleUrl: URL
    public let createdAt: Date
}

extension Call where Input == NoInput, Output == CalendarFeed { public static var resetCalendarFeed: Self { .init(.resetCalendarFeed) } }
extension Call where Input == NoInput, Output == CalendarFeed { public static var createCalendarFeed: Self { .init(.createCalendarFeed) } }

public struct DivisionView: Codable, Sendable, Equatable, Hashable {
    public let format: String
    public let gender: String
    public let ageMin: Int?
    public let ageMax: Int?
    public let level: EventLevelLimit?
    public let entries: Int
    public let unpaired: Int
    public let drawStatus: String
    public let drawLinkLabel: String?
}

public struct DrawEntry: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public let key: String
    public let names: [String]
    public let ratings: [[Rating]]
    public let tiers: [String?]
    public let seedRating: Double?
    public let seed: Int?
    public let registrationIds: [String]
    public let noPhotos: [Bool]?
    public var id: String { key }
    public var isBye: Bool { key == "bye" }
    public var label: String { names.joined(separator: " / ") }
}

public struct MatchView: Decodable, Sendable, Equatable, Identifiable, Hashable {
    public struct SetScore: Codable, Sendable, Equatable, Hashable {
        public let a: Int
        public let b: Int
        public let tiebreak: Int?
        public init(a: Int, b: Int, tiebreak: Int? = nil) { self.a = a; self.b = b; self.tiebreak = tiebreak }
    }
    public struct Tiebreak: Codable, Sendable, Equatable, Hashable {
        public let a: Int
        public let b: Int
        public init(a: Int, b: Int) { self.a = a; self.b = b }
    }
    public let id: String
    public let round: Int
    public let roundLabel: String
    public let position: Int
    public let a: DrawEntry?
    public let b: DrawEntry?
    public let startsAt: Date?
    public let courtLabel: String?
    public let status: String
    public let outcome: String?
    public let sets: [SetScore]?
    public let matchTiebreak: Tiebreak?
    public let winner: String?
    public let scoreLabel: String?
    public let optionId: String?
    public let divisionLabel: String?
}

public struct DrawView: Decodable, Sendable, Equatable {
    public struct Round: Decodable, Sendable, Equatable, Identifiable {
        public let round: Int
        public let label: String
        public let matches: [MatchView]
        public var id: Int { round }
    }
    public struct Standing: Decodable, Sendable, Equatable, Identifiable {
        public let entry: DrawEntry
        public let played: Int
        public let wins: Int
        public let losses: Int
        public let setsWon: Int
        public let setsLost: Int
        public let gamesWon: Int
        public let gamesLost: Int
        public let rank: Int
        public var id: String { entry.key }
    }
    public struct Permissions: Decodable, Sendable, Equatable {
        public let canRunDraw: Bool
        public let canScore: Bool
    }
    public let eventId: String
    public let optionId: String
    public let divisionLabel: String
    public let timezone: String
    public let format: String
    public let status: String
    public let entries: [DrawEntry]
    public let rounds: [Round]
    public let standings: [Standing]?
    public let permissions: Permissions
}

public struct DrawInput: Encodable, Sendable {
    public let eventId: String
    public let optionId: String
    public init(eventId: String, optionId: String) { self.eventId = eventId; self.optionId = optionId }
}

public struct GenerateDrawInput: Encodable, Sendable {
    public let optionId: String
    public let format: String
    public let seeding: String
    public init(optionId: String, format: String, seeding: String) { self.optionId = optionId; self.format = format; self.seeding = seeding }
}

public struct OptionIdInput: Encodable, Sendable {
    public let optionId: String
    public init(optionId: String) { self.optionId = optionId }
}

public struct ScheduleMatchInput: Encodable, Sendable {
    public let matchId: String
    public let startsAt: Date?
    public let courtLabel: String?
    public init(matchId: String, startsAt: Date?, courtLabel: String?) { self.matchId = matchId; self.startsAt = startsAt; self.courtLabel = courtLabel }
    private enum Keys: String, CodingKey { case matchId, startsAt, courtLabel }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(matchId, forKey: .matchId)
        try c.encode(startsAt, forKey: .startsAt)
        try c.encode(courtLabel, forKey: .courtLabel)
    }
}

public struct MatchResultInput: Encodable, Sendable {
    public let matchId: String
    public let outcome: String
    public let winner: String
    public let sets: [MatchView.SetScore]?
    public let matchTiebreak: MatchView.Tiebreak?
    public init(matchId: String, outcome: String, winner: String, sets: [MatchView.SetScore]?, matchTiebreak: MatchView.Tiebreak?) {
        self.matchId = matchId; self.outcome = outcome; self.winner = winner; self.sets = sets; self.matchTiebreak = matchTiebreak
    }
}

public struct MatchIdInput: Encodable, Sendable {
    public let matchId: String
    public init(matchId: String) { self.matchId = matchId }
}

public struct PairInput: Encodable, Sendable {
    public let registrationId: String
    public let partnerRegistrationId: String
    public init(registrationId: String, partnerRegistrationId: String) { self.registrationId = registrationId; self.partnerRegistrationId = partnerRegistrationId }
}

extension Call where Input == DrawInput, Output == DrawView { public static var getDraw: Self { .init(.getDraw) } }
extension Call where Input == GenerateDrawInput, Output == DrawView { public static var makeDraw: Self { .init(.makeDraw) } }
extension Call where Input == OptionIdInput, Output == DrawView { public static var publishDraw: Self { .init(.publishDraw) } }
extension Call where Input == ScheduleMatchInput, Output == Ignored { public static var scheduleMatch: Self { .init(.scheduleMatch) } }
extension Call where Input == MatchResultInput, Output == DrawView { public static var setMatchResult: Self { .init(.setMatchResult) } }
extension Call where Input == MatchIdInput, Output == DrawView { public static var clearMatchResult: Self { .init(.clearMatchResult) } }
extension Call where Input == PairInput, Output == Ignored { public static var pairRegistration: Self { .init(.pairRegistration) } }
extension Call where Input == RegistrationIdInput, Output == Ignored { public static var unpairRegistration: Self { .init(.unpairRegistration) } }
