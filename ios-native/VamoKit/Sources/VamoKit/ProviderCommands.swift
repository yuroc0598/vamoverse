import Foundation

public struct SessionsListInput: Encodable, Sendable {
    public let days: Int?
    public let offsetDays: Int?
    public init(days: Int? = nil, offsetDays: Int? = nil) { self.days = days; self.offsetDays = offsetDays }
}

public struct OfferingIdInput: Encodable, Sendable {
    public let offeringId: String
    public init(offeringId: String) { self.offeringId = offeringId }
}

public struct AddPlayerInput: Encodable, Sendable {
    public let sessionId: String
    public let playerId: String
    public let allFuture: Bool
    public init(sessionId: String, playerId: String, allFuture: Bool) { self.sessionId = sessionId; self.playerId = playerId; self.allFuture = allFuture }
}

public struct AttendanceInput: Encodable, Sendable {
    public let bookingId: String
    public let outcome: String
    public init(bookingId: String, outcome: String) { self.bookingId = bookingId; self.outcome = outcome }
}

public struct UpdateSessionInput: Encodable, Sendable {
    public let sessionId: String
    public let date: String
    public let startTime: String
    public let durationMinutes: Int
    public let capacity: Int
    public let note: String?
    public let courtStatus: String
    public let courtConfirmation: String?
    public var allowOverlap: Bool?
    public var removeEmpty: Bool?
    public var courtId: String?
    public var repeatChoice: String?

    public init(sessionId: String, date: String, startTime: String, durationMinutes: Int, capacity: Int, note: String?, courtStatus: String, courtConfirmation: String?) {
        self.sessionId = sessionId; self.date = date; self.startTime = startTime; self.durationMinutes = durationMinutes
        self.capacity = capacity; self.note = note; self.courtStatus = courtStatus; self.courtConfirmation = courtConfirmation
    }

    private enum Keys: String, CodingKey { case sessionId, date, startTime, durationMinutes, capacity, note, courtStatus, courtConfirmation, allowOverlap, removeEmpty, courtId, repeatChoice = "repeat" }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(sessionId, forKey: .sessionId)
        try c.encode(date, forKey: .date)
        try c.encode(startTime, forKey: .startTime)
        try c.encode(durationMinutes, forKey: .durationMinutes)
        try c.encode(capacity, forKey: .capacity)
        try c.encode(note, forKey: .note)
        try c.encode(courtStatus, forKey: .courtStatus)
        try c.encode(courtConfirmation, forKey: .courtConfirmation)
        try c.encodeIfPresent(allowOverlap, forKey: .allowOverlap)
        try c.encodeIfPresent(removeEmpty, forKey: .removeEmpty)
        try c.encodeIfPresent(courtId, forKey: .courtId)
        try c.encodeIfPresent(repeatChoice, forKey: .repeatChoice)
    }
}

public struct CancelSessionInput: Encodable, Sendable {
    public let sessionId: String
    public let reason: String?
    public init(sessionId: String, reason: String?) { self.sessionId = sessionId; self.reason = reason }
}

public struct DayInput: Encodable, Sendable {
    public let date: String
    public init(date: String) { self.date = date }
}

public struct CancelDayInput: Encodable, Sendable {
    public let date: String
    public let reason: String?
    public init(date: String, reason: String?) { self.date = date; self.reason = reason }
}

public struct PostDayPlanInput: Encodable, Sendable {
    public let eventId: String
    public let dayId: String
    public let skills: [String]
    public let note: String?
    public init(eventId: String, dayId: String, skills: [String], note: String?) { self.eventId = eventId; self.dayId = dayId; self.skills = skills; self.note = note }
}

public struct OfferingInput: Encodable, Sendable {
    public var offeringId: String?
    public var kind: String?
    public var title: String
    public var description: String?
    public var discipline: String?
    public var audience: String
    public var ageMin: Int?
    public var ageMax: Int?
    public var capacity: Int
    public var priceCents: Int
    public var methods: [PayMethod]
    public var cardTiming: String?
    public var acceptsCredits: Bool
    public var levelSystem: String?
    public var levelMin: Double?
    public var levelMax: Double?
    public var levelTiers: [String]?
    public var visibility: String
    public var courtId: String?
    public var locationName: String?
    public var locationNote: String?
    public var startDate: String
    public var startTime: String
    public var durationMinutes: Int
    public var slotsPerDay: Int
    public var repeatWeekdays: [Int]?
    public var repeatEveryWeeks: Int
    public var endDate: String?
    public var playerId: String?
    public var forPlayerId: String?
    public var forPhone: String?
    public var forName: String?
    public var allowOverlap: Bool?
    public var removeEmpty: Bool?
    public var skipEventDays: Bool?
    public var holidays: String?

    public init(offeringId: String? = nil, kind: String? = nil, title: String, description: String?, discipline: String?, audience: String,
                capacity: Int, priceCents: Int, methods: [PayMethod], cardTiming: String?, acceptsCredits: Bool, levelSystem: String?, levelMin: Double?, levelMax: Double?,
                levelTiers: [String]? = nil, visibility: String, courtId: String?, locationName: String?, locationNote: String?, startDate: String, startTime: String,
                durationMinutes: Int, slotsPerDay: Int, repeatWeekdays: [Int]?, repeatEveryWeeks: Int, endDate: String?, ageMin: Int? = nil, ageMax: Int? = nil) {
        self.offeringId = offeringId; self.kind = kind; self.title = title; self.description = description; self.discipline = discipline
        self.audience = audience; self.ageMin = ageMin; self.ageMax = ageMax; self.capacity = capacity; self.priceCents = priceCents; self.methods = methods; self.cardTiming = cardTiming
        self.acceptsCredits = acceptsCredits; self.levelSystem = levelSystem; self.levelMin = levelMin; self.levelMax = levelMax
        self.levelTiers = levelTiers
        self.visibility = visibility; self.courtId = courtId; self.locationName = locationName; self.locationNote = locationNote
        self.startDate = startDate; self.startTime = startTime; self.durationMinutes = durationMinutes; self.slotsPerDay = slotsPerDay
        self.repeatWeekdays = repeatWeekdays; self.repeatEveryWeeks = repeatEveryWeeks; self.endDate = endDate
    }

    private enum Keys: String, CodingKey {
        case offeringId, kind, title, description, discipline, audience, ageMin, ageMax, capacity, priceCents, methods, cardTiming, acceptsCredits, levelSystem,
             levelMin, levelMax, visibility, courtId, locationName, locationNote, startDate, startTime, durationMinutes, slotsPerDay,
             repeatWeekdays, repeatEveryWeeks, endDate, levelTiers, playerId, forPlayerId, forPhone, forName, allowOverlap, removeEmpty, skipEventDays, holidays
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(offeringId, forKey: .offeringId)
        try c.encodeIfPresent(playerId, forKey: .playerId)
        try c.encodeIfPresent(forPlayerId, forKey: .forPlayerId)
        try c.encodeIfPresent(forPhone, forKey: .forPhone)
        try c.encodeIfPresent(forName, forKey: .forName)
        try c.encodeIfPresent(kind, forKey: .kind)
        try c.encode(title, forKey: .title)
        try c.encode(description, forKey: .description)
        try c.encode(discipline, forKey: .discipline)
        try c.encode(audience, forKey: .audience)
        try c.encodeIfPresent(ageMin, forKey: .ageMin)
        try c.encodeIfPresent(ageMax, forKey: .ageMax)
        try c.encode(capacity, forKey: .capacity)
        try c.encode(priceCents, forKey: .priceCents)
        try c.encode(methods, forKey: .methods)
        try c.encode(cardTiming, forKey: .cardTiming)
        try c.encode(acceptsCredits, forKey: .acceptsCredits)
        try c.encode(levelSystem, forKey: .levelSystem)
        try c.encode(levelMin, forKey: .levelMin)
        try c.encode(levelMax, forKey: .levelMax)
        try c.encode(levelTiers.flatMap { $0.isEmpty ? nil : $0 }, forKey: .levelTiers)
        try c.encode(visibility, forKey: .visibility)
        try c.encode(courtId, forKey: .courtId)
        try c.encode(locationName, forKey: .locationName)
        try c.encode(locationNote, forKey: .locationNote)
        try c.encode(startDate, forKey: .startDate)
        try c.encode(startTime, forKey: .startTime)
        try c.encode(durationMinutes, forKey: .durationMinutes)
        try c.encode(slotsPerDay, forKey: .slotsPerDay)
        try c.encode(repeatWeekdays, forKey: .repeatWeekdays)
        try c.encode(repeatEveryWeeks, forKey: .repeatEveryWeeks)
        try c.encode(endDate, forKey: .endDate)
        try c.encodeIfPresent(allowOverlap, forKey: .allowOverlap)
        try c.encodeIfPresent(removeEmpty, forKey: .removeEmpty)
        try c.encodeIfPresent(skipEventDays, forKey: .skipEventDays)
        try c.encodeIfPresent(holidays, forKey: .holidays)
    }
}

public struct MarkPaidInput: Encodable, Sendable {
    public let bookingId: String?
    public let registrationId: String?
    public let method: PayMethod?
    public init(bookingId: String? = nil, registrationId: String? = nil, method: PayMethod?) {
        self.bookingId = bookingId; self.registrationId = registrationId; self.method = method
    }
}

public struct ClientDetail: Decodable, Sendable, Equatable {
    public struct Lesson: Decodable, Sendable, Equatable, Identifiable {
        public let sessionId: String?
        public let title: String
        public let whenText: String
        public let statusLabel: String?
        public var id: String { sessionId ?? "\(title)·\(whenText)" }
    }

    public struct Camp: Decodable, Sendable, Equatable, Identifiable {
        public let eventId: String
        public let registrationId: String?
        public let title: String
        public let dateText: String
        public let statusLabel: String?
        public var id: String { registrationId ?? eventId }
    }

    public struct NotPaid: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let bookingId: String?
            public let registrationId: String?
            public let title: String
            public let whenText: String
            public let amountCents: Int
            public let markPaidConfirm: String?
            public let markPaidMethods: [PayMethod]?
            public let markPaidMethod: PayMethod?
            public let markPaidLabel: String?
            public var id: String { bookingId ?? registrationId ?? title }
        }
        public let amountCents: Int
        public let text: String
        public let rows: [Row]?
    }

    public struct ThreadTarget: Decodable, Sendable, Equatable {
        public let playerId: String
    }

    public struct ComingUp: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let sessionId: String
            public let bookingId: String?
            public let kind: String?
            public let title: String
            public let whenText: String
            public let statusLabel: String?
            public let paymentText: String?
            public let methodText: String?
            public let amountCents: Int
            public let markPaidConfirm: String?
            public let markPaidMethods: [PayMethod]?
            public let markPaidMethod: PayMethod?
            public let markPaidLabel: String?
            public var id: String { bookingId ?? sessionId }
        }
        public let title: String
        public let amountCents: Int
        public let rows: [Row]
    }
    public let comingUp: ComingUp?

    public let playerId: String
    public let playerName: String
    public let photoUrl: String?
    public let junior: Bool
    public let age: Int?
    public let ratingText: String?
    public let contactName: String
    public let contactUsername: String?
    public let notes: String?
    public let lessons: [Lesson]
    public struct Paid: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let bookingId: String?
            public let registrationId: String?
            public let title: String
            public let whenText: String
            public let amountCents: Int
            public let text: String?
            public let fix: PaidFix?
            public var id: String { bookingId ?? registrationId ?? "\(title)·\(whenText)" }
        }
        public let title: String
        public let rows: [Row]
    }

    public let camps: [Camp]
    public let campsTitle: String?
    public let paid: Paid?
    public let whoText: String?
    public let history: [LessonHistoryRow]?
    public let groups: [ClientGroup]?
    public struct Prepaid: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let id: String
            public let label: String
            public let kinds: [String]
            public let durationMinutes: Int?
            public let left: Int
            public let of: Int
            public let text: String
            public let useByText: String?
            public let expiresAt: Date?
        }
        public let title: String
        public let rows: [Row]
    }
    public let prepaid: Prepaid?
    public let lastSessionAt: Date?
    public let notPaid: NotPaid?
    public let threadTarget: ThreadTarget?
    /// Pair-block state from `clients.get` (BE 16f-7, additive). Absent => unblocked.
    public let blocked: String?
}

extension Command where Input == PlayerIdInput, Output == ClientDetail { public static var clientsGet: Self { .init("clients.get") } }
public struct MarkPaidResult: Decodable, Sendable, Equatable {
    public let message: String?
    public let undoLabel: String?
    public let undoUntil: Date?
}

public struct UnmarkPaidResult: Decodable, Sendable, Equatable {
    public let message: String?
}

public struct StopPreview: Decodable, Sendable, Equatable {
    public let title: String
    public let body: String
    public let bookedCount: Int
    public let cancelLabel: String?
    public let keepLabel: String?
    public let backLabel: String
}

public struct ArchiveInput: Encodable, Sendable {
    public let offeringId: String
    public let cancelBooked: Bool
    public init(offeringId: String, cancelBooked: Bool) { self.offeringId = offeringId; self.cancelBooked = cancelBooked }
}

extension Command where Input == MarkPaidInput, Output == MarkPaidResult {
    public static var bookingsMarkPaid: Self { .init("bookings.markPaid") }
    public static var eventsMarkPaid: Self { .init("events.markPaid") }
}
extension Command where Input == BookingInput, Output == UnmarkPaidResult { public static var bookingsUnmarkPaid: Self { .init("bookings.unmarkPaid") } }
extension Command where Input == RegistrationIdInput, Output == UnmarkPaidResult { public static var eventsUnmarkPaid: Self { .init("events.unmarkPaid") } }
public struct AddDateInput: Encodable, Sendable {
    public let offeringId: String
    public let date: String
    public init(offeringId: String, date: String) { self.offeringId = offeringId; self.date = date }
}

public struct DateAdded: Decodable, Sendable, Equatable {
    public let sessionId: String?
    public let message: String?
}

extension Command where Input == AddDateInput, Output == DateAdded { public static var offeringsAddDate: Self { .init("offerings.addDate") } }

public struct EmptyDatesRemoved: Decodable, Sendable, Equatable {
    public let removed: Int
    public let message: String?
}

extension Command where Input == OfferingIdInput, Output == EmptyDatesRemoved { public static var offeringsRemoveEmptyDates: Self { .init("offerings.removeEmptyDates") } }
extension Command where Input == OfferingIdInput, Output == StopPreview { public static var offeringsStopPreview: Self { .init("offerings.stopPreview") } }

public struct ClientsListInput: Encodable, Sendable {
    public let search: String?
    public let includeArchived: Bool?
    public let booked: Bool?
    public init(search: String? = nil, includeArchived: Bool? = nil, booked: Bool? = nil) { self.search = search; self.includeArchived = includeArchived; self.booked = booked }
}

public struct ImportInvitesInput: Encodable, Sendable {
    public struct Contact: Encodable, Sendable {
        public let name: String
        public let email: String?
        public let phone: String?
        public init(name: String, email: String?, phone: String?) { self.name = name; self.email = email; self.phone = phone }
    }

    public let text: String?
    public let contacts: [Contact]?
    public static func text(_ text: String) -> Self { .init(text: text, contacts: nil) }
    public static func contacts(_ contacts: [Contact]) -> Self { .init(text: nil, contacts: contacts) }
}

public struct PreviewImportInput: Encodable, Sendable {
    public let text: String
    public init(text: String) { self.text = text }
}

public struct ImportPreview: Decodable, Sendable, Equatable {
    public struct Row: Decodable, Sendable, Equatable {
        public let name: String
        public let email: String?
        public let phone: String?
    }

    public let rows: [Row]
    public let skipped: [String]
}

public struct InviteIdInput: Encodable, Sendable {
    public let inviteId: String
    public init(inviteId: String) { self.inviteId = inviteId }
}

public struct ClientNotesInput: Encodable, Sendable {
    public let playerId: String
    public let notes: String?
    public init(playerId: String, notes: String?) { self.playerId = playerId; self.notes = notes }

    private enum Keys: String, CodingKey { case playerId, notes }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(playerId, forKey: .playerId)
        try c.encode(notes, forKey: .notes)
    }
}

public struct MoneyInput: Encodable, Sendable {
    public let days: Int?
    public init(days: Int? = nil) { self.days = days }
}

public struct AccountUpdateInput: Encodable, Sendable {
    public enum EmailChange: Sendable, Equatable {
        case keep
        case set(String)
        case clear
    }

    public let displayName: String
    public let notifyEmail: Bool
    public let notifySms: Bool
    public let notifyPush: Bool
    public let email: EmailChange
    public init(displayName: String, notifyEmail: Bool, notifySms: Bool, notifyPush: Bool, email: EmailChange = .keep) {
        self.displayName = displayName; self.notifyEmail = notifyEmail; self.notifySms = notifySms; self.notifyPush = notifyPush; self.email = email
    }

    private enum Keys: String, CodingKey { case displayName, notifyEmail, notifySms, notifyPush, email }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(displayName, forKey: .displayName)
        try c.encode(notifyEmail, forKey: .notifyEmail)
        try c.encode(notifySms, forKey: .notifySms)
        try c.encode(notifyPush, forKey: .notifyPush)
        switch email {
        case .keep: break
        case .set(let value): try c.encode(value, forKey: .email)
        case .clear: try c.encodeNil(forKey: .email)
        }
    }
}

public struct AccountPatchInput: Encodable, Sendable {
    public let displayName: String?
    public let username: String?
    public let findVisibility: FindVisibility?
    public let showNameInNewGroups: Bool?
    public let notifyEmail: Bool?
    public let notifySms: Bool?
    public let notifyPush: Bool?
    public let email: AccountUpdateInput.EmailChange
    public let city: CityChange

    public enum CityChange: Sendable, Equatable {
        case keep
        case set(String)
        case clear
    }

    public init(displayName: String? = nil, username: String? = nil, findVisibility: FindVisibility? = nil, showNameInNewGroups: Bool? = nil,
                notifyEmail: Bool? = nil, notifySms: Bool? = nil, notifyPush: Bool? = nil, email: AccountUpdateInput.EmailChange = .keep, city: CityChange = .keep) {
        self.displayName = displayName; self.username = username; self.findVisibility = findVisibility; self.showNameInNewGroups = showNameInNewGroups
        self.notifyEmail = notifyEmail; self.notifySms = notifySms; self.notifyPush = notifyPush; self.email = email; self.city = city
    }

    private enum Keys: String, CodingKey { case displayName, username, findVisibility, showNameInNewGroups, notifyEmail, notifySms, notifyPush, email, city }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(displayName, forKey: .displayName)
        try c.encodeIfPresent(username, forKey: .username)
        try c.encodeIfPresent(findVisibility, forKey: .findVisibility)
        try c.encodeIfPresent(showNameInNewGroups, forKey: .showNameInNewGroups)
        try c.encodeIfPresent(notifyEmail, forKey: .notifyEmail)
        try c.encodeIfPresent(notifySms, forKey: .notifySms)
        try c.encodeIfPresent(notifyPush, forKey: .notifyPush)
        switch email {
        case .keep: break
        case .set(let value): try c.encode(value, forKey: .email)
        case .clear: try c.encodeNil(forKey: .email)
        }
        switch city {
        case .keep: break
        case .set(let value): try c.encode(value, forKey: .city)
        case .clear: try c.encodeNil(forKey: .city)
        }
    }
}

public struct SuggestUsernameInput: Encodable, Sendable {
    public let name: String
    public init(name: String) { self.name = name }
}

public struct SuggestedUsername: Decodable, Sendable, Equatable {
    public let username: String
}

public struct PhotoSetInput: Encodable, Sendable {
    public let playerId: String?
    public let image: String
    public init(playerId: String? = nil, image: String) { self.playerId = playerId; self.image = image }
}

public struct PhotoRemoveInput: Encodable, Sendable {
    public let playerId: String?
    public init(playerId: String? = nil) { self.playerId = playerId }
}

public struct PhotoSaved: Decodable, Sendable, Equatable {
    public let photoUrl: String?
}

public struct OfferingsAllInput: Encodable, Sendable {
    public let kind: String
    public init(kind: String) { self.kind = kind }
}

public struct OfferingPriceInput: Encodable, Sendable {
    public let offeringId: String
    public let priceCents: Int
    public init(offeringId: String, priceCents: Int) { self.offeringId = offeringId; self.priceCents = priceCents }
}

extension Command where Input == OfferingPriceInput, Output == OfferingSaved { public static var offeringsSetPrice: Self { .init("offerings.update") } }

public struct LessonItem: Decodable, Sendable, Equatable, Identifiable {
    public let type: String
    public let id: String
    public let title: String
    public let kind: String
    public let kindLabel: String
    public let summary: String
    public let priceText: String
    public let cancelText: String
    public let seriesText: String?
    public let statusLabel: String?
    public let factLines: [String]?
    public let displayTitle: String?
    public let cancelLine: String?
    public let lessonType: String?
    public let startYear: Int?
    public let hasIncome: Bool?
    public var shownTitle: String { displayTitle ?? title }
    public var shownCancel: String { cancelLine ?? cancelText }
    public var isEvent: Bool { type == "event" }
}

public struct AllOfferings: Decodable, Sendable, Equatable {
    public let current: [LessonItem]
    public let past: [LessonItem]
    public init(current: [LessonItem], past: [LessonItem]) { self.current = current; self.past = past }
}

public struct DeleteAccountInput: Encodable, Sendable {
    public let confirm: String
    public init(confirm: String) { self.confirm = confirm }
}

public struct ProviderSetupInput: Encodable, Sendable {
    public let offersCoaching: Bool
    public let offersHitting: Bool
    public init(offersCoaching: Bool, offersHitting: Bool) { self.offersCoaching = offersCoaching; self.offersHitting = offersHitting }
}

public struct ProviderUpdateInput: Encodable, Sendable {
    public var slug: String
    public var headline: String
    public var bio: String
    public var homeArea: String
    public var timezone: String
    public var offersCoaching: Bool
    public var offersHitting: Bool
    public var roleLabel: String?
    public var ratePrivateCents: Int?
    public var rateSemiPrivateCents: Int?
    public var rateGroupCents: Int?
    public var rateHittingCents: Int?
    public var cancelWindowHours: Int
    public var lateCancelFeePct: Int
    public var noShowFeePct: Int
    public var listed: Bool

    public init(_ s: ProviderSettings) {
        slug = s.slug; headline = s.headline ?? ""; bio = s.bio ?? ""; homeArea = s.homeArea ?? ""; timezone = s.timezone
        offersCoaching = s.offersCoaching; offersHitting = s.offersHitting; roleLabel = s.roleLabel
        ratePrivateCents = s.ratePrivateCents; rateSemiPrivateCents = s.rateSemiPrivateCents; rateGroupCents = s.rateGroupCents; rateHittingCents = s.rateHittingCents
        cancelWindowHours = s.cancelWindowHours; lateCancelFeePct = s.lateCancelFeePct; noShowFeePct = s.noShowFeePct; listed = s.listed
    }

    private enum Keys: String, CodingKey {
        case slug, headline, bio, homeArea, timezone, offersCoaching, offersHitting, roleLabel, ratePrivateCents, rateSemiPrivateCents, rateGroupCents,
             rateHittingCents, cancelWindowHours, lateCancelFeePct, noShowFeePct, listed
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(slug, forKey: .slug)
        try c.encode(headline, forKey: .headline)
        try c.encode(bio, forKey: .bio)
        try c.encode(homeArea, forKey: .homeArea)
        try c.encode(timezone, forKey: .timezone)
        try c.encode(offersCoaching, forKey: .offersCoaching)
        try c.encode(offersHitting, forKey: .offersHitting)
        try c.encodeIfPresent(roleLabel, forKey: .roleLabel)
        try c.encode(ratePrivateCents, forKey: .ratePrivateCents)
        try c.encode(rateSemiPrivateCents, forKey: .rateSemiPrivateCents)
        try c.encode(rateGroupCents, forKey: .rateGroupCents)
        try c.encode(rateHittingCents, forKey: .rateHittingCents)
        try c.encode(cancelWindowHours, forKey: .cancelWindowHours)
        try c.encode(lateCancelFeePct, forKey: .lateCancelFeePct)
        try c.encode(noShowFeePct, forKey: .noShowFeePct)
        try c.encode(listed, forKey: .listed)
    }
}

public struct CourtInput: Encodable, Sendable {
    public let name: String
    public let address: String?
    public let notes: String?
    public let bookingUrl: String?
    public let bookingNote: String?
    public let id: String?
    public let active: Bool?
    public let latitude: Double?
    public let longitude: Double?
    public let placeId: String?
    public init(name: String, address: String?, notes: String?, bookingUrl: String?, bookingNote: String?, id: String? = nil, active: Bool? = nil, latitude: Double? = nil, longitude: Double? = nil, placeId: String? = nil) {
        self.name = name; self.address = address; self.notes = notes; self.bookingUrl = bookingUrl; self.bookingNote = bookingNote
        self.id = id; self.active = active
        self.latitude = latitude; self.longitude = longitude; self.placeId = placeId
    }
}

public struct CourtIdInput: Encodable, Sendable {
    public let courtId: String
    public init(courtId: String) { self.courtId = courtId }
}

public struct CourtsReorderInput: Encodable, Sendable, Equatable {
    public let courtIds: [String]
    public init(courtIds: [String]) { self.courtIds = courtIds }
}

public struct SafetyInput: Encodable, Sendable {
    public let method: String
    public let reference: String
    public init(method: String, reference: String) { self.method = method; self.reference = reference }
}

public struct PackageInput: Encodable, Sendable {
    public let id: String?
    public let name: String
    public let credits: Int
    public let priceCents: Int
    public let validDays: Int?
    public let durationMinutes: Int
    public let kinds: [String]
    public let active: Bool?

    public init(id: String? = nil, name: String, credits: Int, priceCents: Int, validDays: Int?, durationMinutes: Int, kinds: [String], active: Bool? = nil) {
        self.id = id; self.name = name; self.credits = credits; self.priceCents = priceCents; self.validDays = validDays; self.durationMinutes = durationMinutes; self.kinds = kinds; self.active = active
    }

    private enum Keys: String, CodingKey { case id, name, credits, priceCents, validDays, durationMinutes, kinds, active }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(credits, forKey: .credits)
        try c.encode(priceCents, forKey: .priceCents)
        try c.encode(validDays, forKey: .validDays)
        try c.encode(durationMinutes, forKey: .durationMinutes)
        try c.encode(kinds, forKey: .kinds)
        try c.encodeIfPresent(active, forKey: .active)
    }
}

public struct OfferingMoveInput: Encodable, Sendable {
    public let offeringId: String
    public let startDate: String?
    public let startTime: String?
    public var allowOverlap: Bool?
    public var removeEmpty: Bool?
    public var fromSessionId: String?
    public init(offeringId: String, startDate: String? = nil, startTime: String? = nil, fromSessionId: String? = nil) {
        self.offeringId = offeringId
        self.startDate = startDate
        self.startTime = startTime
        self.fromSessionId = fromSessionId
    }
}

extension Command where Input == NoInput, Output == ProviderSettings { public static var providerSettings: Self { .init("provider.settings") } }
extension Command where Input == SessionsListInput, Output == [SessionView] { public static var sessionsList: Self { .init("sessions.list") } }
extension Command where Input == SessionIdInput, Output == SessionView { public static var sessionsGet: Self { .init("sessions.get") } }
extension Command where Input == SessionIdInput, Output == [RosterEntry] { public static var sessionsRoster: Self { .init("sessions.roster") } }
extension Command where Input == UpdateSessionInput, Output == Notified { public static var sessionsUpdate: Self { .init("sessions.update") } }
extension Command where Input == UpdateSessionInput, Output == UpdatePreview { public static var sessionsUpdatePreview: Self { .init("sessions.updatePreview") } }
extension Command where Input == UpdateSessionInput, Output == MovePreview { public static var sessionsMovePreview: Self { .init("sessions.movePreview") } }
extension Command where Input == UpdateSessionInput, Output == Notified { public static var sessionsMove: Self { .init("sessions.move") } }
extension Command where Input == BookingInput, Output == AdmitResult { public static var bookingsAdmit: Self { .init("bookings.admit") } }
extension Command where Input == CancelSessionInput, Output == DayCancelled { public static var sessionsCancel: Self { .init("sessions.cancel") } }

public struct RemoveSeriesInput: Encodable, Sendable {
    public let sessionId: String
    public init(sessionId: String) { self.sessionId = sessionId }
}

public struct RemoveSeriesResult: Decodable, Sendable, Equatable {
    public let cancelledIds: [String]?
}

extension Command where Input == RemoveSeriesInput, Output == RemoveSeriesResult { public static var sessionsRemoveSeries: Self { .init("sessions.removeSeries") } }
extension Command where Input == CancelDayInput, Output == DayCancelled { public static var sessionsCancelDay: Self { .init("sessions.cancelDay") } }
extension Command where Input == DayInput, Output == DayCancelPreview { public static var dayCancelPreview: Self { .init("day.cancelPreview") } }
extension Command where Input == CancelDayInput, Output == DayCancelDone { public static var dayCancel: Self { .init("day.cancel") } }
extension Command where Input == PostDayPlanInput, Output == Notified { public static var eventsPostDayPlan: Self { .init("events.postDayPlan") } }
extension Command where Input == SetFocusInput, Output == FocusView { public static var sessionsSetFocus: Self { .init("sessions.setFocus") } }
extension Command where Input == AddPlayerInput, Output == PlayersAdded { public static var bookingsAddPlayer: Self { .init("bookings.addPlayer") } }
extension Command where Input == BookingInput, Output == Answered {
    public static var bookingsApprove: Self { .init("bookings.approve") }
    public static var bookingsDecline: Self { .init("bookings.decline") }
}
extension Command where Input == BookingInput, Output == Ignored {
    public static var bookingsWaiveFee: Self { .init("bookings.waiveFee") }
}
extension Command where Input == AttendanceInput, Output == Ignored { public static var bookingsAttendance: Self { .init("bookings.attendance") } }
extension Command where Input == NoInput, Output == [Offering] { public static var offeringsList: Self { .init("offerings.list") } }
extension Command where Input == OfferingIdInput, Output == Offering { public static var offeringsGet: Self { .init("offerings.get") } }
extension Command where Input == OfferingInput, Output == OfferingSaved {
    public static var offeringsCreate: Self { .init("offerings.create") }
    public static var offeringsUpdate: Self { .init("offerings.update") }
    public static var offeringsMove: Self { .init("offerings.move") }
}
extension Command where Input == OfferingInput, Output == MovePreview { public static var offeringsMovePreview: Self { .init("offerings.movePreview") } }
extension Command where Input == OfferingMoveInput, Output == Notified { public static var offeringsMoveDates: Self { .init("offerings.move") } }
extension Command where Input == OfferingMoveInput, Output == MovePreview { public static var offeringsMoveDatesPreview: Self { .init("offerings.movePreview") } }
extension Command where Input == ArchiveInput, Output == SeriesStopped { public static var offeringsArchive: Self { .init("offerings.archive") } }
extension Command where Input == ClientsListInput, Output == [Client] { public static var clientsList: Self { .init("clients.list") } }
extension Command where Input == NoInput, Output == [Invite] { public static var clientsInvites: Self { .init("clients.invites") } }
extension Command where Input == ImportInvitesInput, Output == ImportResult { public static var clientsImport: Self { .init("clients.import") } }
extension Command where Input == InviteIdInput, Output == Ignored { public static var clientsRemoveInvite: Self { .init("clients.removeInvite") } }
extension Command where Input == PreviewImportInput, Output == ImportPreview { public static var clientsPreview: Self { .init("clients.preview") } }
extension Command where Input == ClientNotesInput, Output == Ignored { public static var clientsUpdate: Self { .init("clients.update") } }
extension Command where Input == MoneyInput, Output == MoneySummary { public static var moneySummary: Self { .init("money.summary") } }
extension Command where Input == NoInput, Output == PlanInfo { public static var planGet: Self { .init("plan.get") } }
extension Command where Input == NoInput, Output == [SoldPackage] { public static var creditsSold: Self { .init("credits.sold") } }
extension Command where Input == NoInput, Output == [OwnPackage] { public static var packagesList: Self { .init("packages.list") } }
extension Command where Input == PackageInput, Output == Ignored { public static var packagesSave: Self { .init("packages.save") } }
extension Command where Input == PackageIdInput, Output == Ignored { public static var packagesDeactivate: Self { .init("packages.deactivate") } }
extension Command where Input == PackageIdInput, Output == Ignored { public static var packagesDelete: Self { .init("packages.delete") } }
extension Command where Input == NoInput, Output == MyPayments { public static var paymentsMine: Self { .init("payments.mine") } }
extension Command where Input == NoInput, Output == AccountDetails { public static var accountGet: Self { .init("account.get") } }
extension Command where Input == AccountUpdateInput, Output == Ignored { public static var accountUpdate: Self { .init("account.update") } }
extension Command where Input == AccountPatchInput, Output == Ignored { public static var accountPatch: Self { .init("account.update") } }
extension Command where Input == SuggestUsernameInput, Output == SuggestedUsername { public static var accountSuggestUsername: Self { .init("account.suggestUsername") } }
extension Command where Input == PhotoSetInput, Output == PhotoSaved { public static var photosSet: Self { .init("photos.set") } }
extension Command where Input == PhotoRemoveInput, Output == PhotoSaved { public static var photosRemove: Self { .init("photos.remove") } }
extension Command where Input == OfferingsAllInput, Output == AllOfferings { public static var offeringsAll: Self { .init("offerings.all") } }
extension Command where Input == DeleteAccountInput, Output == Ignored { public static var accountDelete: Self { .init("account.delete") } }
extension Command where Input == ProviderSetupInput, Output == Ignored { public static var providerSetup: Self { .init("provider.setup") } }
extension Command where Input == ProviderUpdateInput, Output == Ignored { public static var providerUpdate: Self { .init("provider.update") } }
extension Command where Input == NoInput, Output == [Court] { public static var courtsList: Self { .init("courts.list") } }
extension Command where Input == CourtInput, Output == Court { public static var courtsSave: Self { .init("courts.save") } }
extension Command where Input == CourtIdInput, Output == Ignored { public static var courtsDelete: Self { .init("courts.delete") } }
extension Command where Input == CourtsReorderInput, Output == [Court] { public static var courtsReorder: Self { .init("courts.reorder") } }
extension Command where Input == SafetyInput, Output == Ignored { public static var safetySubmit: Self { .init("safety.submit") } }
extension Command where Input == NoInput, Output == HostedLink { public static var payoutsConnect: Self { .init("payouts.connect") } }
extension Command where Input == NoInput, Output == Ignored { public static var payoutsRefresh: Self { .init("payouts.refresh") } }
