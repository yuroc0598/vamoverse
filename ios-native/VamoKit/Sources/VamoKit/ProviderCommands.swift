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

public struct SessionEveryoneCameInput: Encodable, Sendable {
    public let sessionId: String
    public let requestId: String?
    public init(sessionId: String, requestId: String? = nil) { self.sessionId = sessionId; self.requestId = requestId }
}

public struct EventEveryoneCameInput: Encodable, Sendable {
    public let eventId: String
    public let dayId: String
    public let requestId: String?
    public init(eventId: String, dayId: String, requestId: String? = nil) { self.eventId = eventId; self.dayId = dayId; self.requestId = requestId }
}

public struct EveryoneMarked: Decodable, Sendable, Equatable {
    public let marked: Int
    public let message: String
}

extension Call where Input == SessionEveryoneCameInput, Output == EveryoneMarked { public static var markEveryoneCame: Self { .init(.markEveryoneCame) } }
extension Call where Input == EventEveryoneCameInput, Output == EveryoneMarked { public static var markEveryoneCameToEvent: Self { .init(.markEveryoneCameToEvent) } }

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
    public var version: String?
    public var priceCents: Int?
    public var levelSystem: String?
    public var levelMin: Double?
    public var levelMax: Double?
    public var levelTiers: [String]?
    public var ageMin: Int?
    public var ageMax: Int?

    public init(sessionId: String, date: String, startTime: String, durationMinutes: Int, capacity: Int, note: String?, courtStatus: String, courtConfirmation: String?) {
        self.sessionId = sessionId; self.date = date; self.startTime = startTime; self.durationMinutes = durationMinutes
        self.capacity = capacity; self.note = note; self.courtStatus = courtStatus; self.courtConfirmation = courtConfirmation
    }

    private enum Keys: String, CodingKey { case sessionId, date, startTime, durationMinutes, capacity, note, courtStatus, courtConfirmation, allowOverlap, removeEmpty, courtId, repeatChoice = "repeat", version, priceCents, levelSystem, levelMin, levelMax, levelTiers, ageMin, ageMax }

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
        try c.encodeIfPresent(version, forKey: .version)
        try c.encodeIfPresent(priceCents, forKey: .priceCents)
        try c.encodeIfPresent(levelSystem, forKey: .levelSystem)
        try c.encodeIfPresent(levelMin, forKey: .levelMin)
        try c.encodeIfPresent(levelMax, forKey: .levelMax)
        try c.encodeIfPresent(levelTiers, forKey: .levelTiers)
        try c.encodeIfPresent(ageMin, forKey: .ageMin)
        try c.encodeIfPresent(ageMax, forKey: .ageMax)
    }
}

public struct CancelSessionInput: Encodable, Sendable {
    public let sessionId: String
    public let reason: String?
    public let reasonKey: String?
    public let note: String?
    public let version: String?
    public init(sessionId: String, reason: String?, reasonKey: String? = nil, note: String? = nil, version: String? = nil) {
        self.sessionId = sessionId; self.reason = reason; self.reasonKey = reasonKey; self.note = note; self.version = version
    }
}

public struct DayInput: Encodable, Sendable {
    public let date: String
    public init(date: String) { self.date = date }
}

public struct CancelDayInput: Encodable, Sendable {
    public let date: String
    public let reason: String?
    public let reasonKey: String?
    public let note: String?
    public let version: String?
    public init(date: String, reason: String?, reasonKey: String? = nil, note: String? = nil, version: String? = nil) { self.date = date; self.reason = reason; self.reasonKey = reasonKey; self.note = note; self.version = version }

    private enum Keys: String, CodingKey { case date, reason, reasonKey, note, version }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: Keys.self)
        try container.encode(date, forKey: .date)
        try container.encode(reason, forKey: .reason)
        try container.encode(reasonKey, forKey: .reasonKey)
        try container.encode(note, forKey: .note)
        try container.encodeIfPresent(version, forKey: .version)
    }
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
    public var forPlayerId: String?
    public var forPhone: String?
    public var forName: String?
    public var lessonRequestId: String?
    public var allowOverlap: Bool?
    public var removeEmpty: Bool?
    public var skipEventDays: Bool?
    public var holidays: String?
    public var chat: String?
    public var archiveAfterWeeks: Int?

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
             repeatWeekdays, repeatEveryWeeks, endDate, levelTiers, forPlayerId, forPhone, forName, lessonRequestId, allowOverlap, removeEmpty, skipEventDays, holidays, chat, archiveAfterWeeks
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(offeringId, forKey: .offeringId)
        try c.encodeIfPresent(forPlayerId, forKey: .forPlayerId)
        try c.encodeIfPresent(forPhone, forKey: .forPhone)
        try c.encodeIfPresent(forName, forKey: .forName)
        try c.encodeIfPresent(lessonRequestId, forKey: .lessonRequestId)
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
        try c.encodeIfPresent(chat, forKey: .chat)
        try c.encodeIfPresent(archiveAfterWeeks, forKey: .archiveAfterWeeks)
    }
}

public struct MarkPaidInput: Encodable, Sendable {
    public let bookingId: String?
    public let registrationId: String?
    public let method: PayMethod?
    public let seenCents: Int?
    public init(bookingId: String? = nil, registrationId: String? = nil, method: PayMethod?, seenCents: Int? = nil) {
        self.bookingId = bookingId; self.registrationId = registrationId; self.method = method; self.seenCents = seenCents
    }
}

public struct ClientDetail: Decodable, Sendable, Equatable {
    public struct Lesson: Decodable, Sendable, Equatable, Identifiable {
        public let sessionId: String?
        public let eventId: String?
        public let title: String
        public let whenText: String
        public let statusLabel: String?
        public let kind: String?
        public var id: String { sessionId ?? "\(title)·\(whenText)" }
    }

    public struct Camp: Decodable, Sendable, Equatable, Identifiable {
        public let eventId: String
        public let registrationId: String?
        public let title: String
        public let dateText: String
        public let statusLabel: String?
        public let kind: String?
        public var id: String { registrationId ?? eventId }
    }

    public struct NotPaid: Decodable, Sendable, Equatable {
        public struct Row: Decodable, Sendable, Equatable, Identifiable {
            public let bookingId: String?
            public let registrationId: String?
            public let title: String
            public let whenText: String
            public let reportedText: String?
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
            public let eventId: String?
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
    public let contactUserId: String?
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
    public struct GroupChat: Decodable, Sendable, Equatable, Identifiable {
        public let threadId: String
        public let title: String
        public let kind: String?
        public var id: String { threadId }
    }
    public struct AddableGroupChat: Decodable, Sendable, Equatable, Identifiable {
        public let threadId: String
        public let title: String
        public var id: String { threadId }
    }
    public let groupChats: [GroupChat]?
    public let addableGroupChats: [AddableGroupChat]?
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

extension Call where Input == PlayerIdInput, Output == ClientDetail { public static var getClient: Self { .init(.getClient) } }
public struct MarkPaidResult: Decodable, Sendable, Equatable {
    public let message: String?
    public let undoLabel: String?
    public let undoUntil: Date?
    public let booking: Booking?
}

public struct BookingMarkPaidInput: Encodable, Sendable {
    public let bookingId: String
    public let method: PayMethod?
    public let seenCents: Int?
    public let gotItCents: Int?
    public init(bookingId: String, method: PayMethod?, seenCents: Int? = nil, gotItCents: Int? = nil) {
        self.bookingId = bookingId; self.method = method; self.seenCents = seenCents; self.gotItCents = gotItCents
    }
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

extension Call where Input == MarkPaidInput, Output == MarkPaidResult { public static var markRegistrationPaid: Self { .init(.markRegistrationPaid) } }
extension Call where Input == BookingMarkPaidInput, Output == MarkPaidResult { public static var markBookingPaid: Self { .init(.markBookingPaid) } }
extension Call where Input == BookingInput, Output == UnmarkPaidResult { public static var undoMarkBookingPaid: Self { .init(.undoMarkBookingPaid) } }
extension Call where Input == RegistrationIdInput, Output == UnmarkPaidResult { public static var undoMarkRegistrationPaid: Self { .init(.undoMarkRegistrationPaid) } }
public struct AddDateInput: Encodable, Sendable {
    public let offeringId: String
    public let date: String
    public init(offeringId: String, date: String) { self.offeringId = offeringId; self.date = date }
}

public struct DateAdded: Decodable, Sendable, Equatable {
    public let sessionId: String?
    public let message: String?
}

extension Call where Input == AddDateInput, Output == DateAdded { public static var addOfferingDate: Self { .init(.addOfferingDate) } }

public struct EmptyDatesRemoved: Decodable, Sendable, Equatable {
    public let removed: Int
    public let message: String?
}

extension Call where Input == OfferingIdInput, Output == EmptyDatesRemoved { public static var removeEmptyDates: Self { .init(.removeEmptyDates) } }
extension Call where Input == OfferingIdInput, Output == StopPreview { public static var previewStopOffering: Self { .init(.previewStopOffering) } }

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
    public let ready: Int
    public let repeated: Int
    public let already: Int

    private enum Keys: String, CodingKey { case rows, skipped, ready, repeated, already }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        rows = try c.decode([Row].self, forKey: .rows)
        skipped = try c.decode([String].self, forKey: .skipped)
        ready = (try? c.decodeIfPresent(Int.self, forKey: .ready)) ?? rows.count
        repeated = (try? c.decodeIfPresent(Int.self, forKey: .repeated)) ?? 0
        already = (try? c.decodeIfPresent(Int.self, forKey: .already)) ?? 0
    }
}

public struct InviteIdInput: Encodable, Sendable {
    public let inviteId: String
    public init(inviteId: String) { self.inviteId = inviteId }
}

public struct ClientNotesInput: Encodable, Sendable {
    public let playerId: String
    public let note: String?
    public init(playerId: String, note: String?) { self.playerId = playerId; self.note = note }

    private enum Keys: String, CodingKey { case playerId, note }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(playerId, forKey: .playerId)
        try c.encode(note, forKey: .note)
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

public struct SetMyPhotoInput: Encodable, Sendable {
    public let image: String
    public init(image: String) { self.image = image }
}

extension Call where Input == SetMyPhotoInput, Output == PhotoSaved { public static var setMyPhoto: Self { .init(.setMyPhoto) } }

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

extension Call where Input == OfferingPriceInput, Output == OfferingSaved { public static var updateOffering: Self { .init(.updateOffering) } }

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
    public let proof: String?
    public init(confirm: String, proof: String? = nil) { self.confirm = confirm; self.proof = proof }

    private enum Keys: String, CodingKey { case confirm, proof }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(confirm, forKey: .confirm)
        try c.encodeIfPresent(proof, forKey: .proof)
    }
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
    public var rateJuniorPrivateCents: Int?
    public var rateSemiPrivateCents: Int?
    public var rateGroupCents: Int?
    public var rateHittingCents: Int?
    public var groupCapacity: Int?
    public var privateMinutes: Int?
    public var hittingMinutes: Int?
    public var cancelWindowHours: Int
    public var lateCancelFeePct: Int
    public var noShowFeePct: Int
    public var listed: Bool

    public init(_ s: ProviderSettings) {
        slug = s.slug; headline = s.headline ?? ""; bio = s.bio ?? ""; homeArea = s.homeArea ?? ""; timezone = s.timezone
        offersCoaching = s.offersCoaching; offersHitting = s.offersHitting; roleLabel = s.roleLabel
        ratePrivateCents = s.ratePrivateCents; rateJuniorPrivateCents = s.rateJuniorPrivateCents; rateSemiPrivateCents = s.rateSemiPrivateCents; rateGroupCents = s.rateGroupCents; rateHittingCents = s.rateHittingCents
        groupCapacity = s.groupCapacity
        privateMinutes = s.privateMinutes; hittingMinutes = s.hittingMinutes
        cancelWindowHours = s.cancelWindowHours; lateCancelFeePct = s.lateCancelFeePct; noShowFeePct = s.noShowFeePct; listed = s.listed
    }

    private enum Keys: String, CodingKey {
        case slug, headline, bio, homeArea, timezone, offersCoaching, offersHitting, roleLabel, ratePrivateCents, rateJuniorPrivateCents, rateSemiPrivateCents, rateGroupCents,
             rateHittingCents, groupCapacity, privateMinutes, hittingMinutes, cancelWindowHours, lateCancelFeePct, noShowFeePct, listed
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
        try c.encode(rateJuniorPrivateCents, forKey: .rateJuniorPrivateCents)
        try c.encode(rateSemiPrivateCents, forKey: .rateSemiPrivateCents)
        try c.encode(rateGroupCents, forKey: .rateGroupCents)
        try c.encode(rateHittingCents, forKey: .rateHittingCents)
        try c.encodeIfPresent(groupCapacity, forKey: .groupCapacity)
        try c.encode(privateMinutes, forKey: .privateMinutes)
        try c.encode(hittingMinutes, forKey: .hittingMinutes)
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
    enum CodingKeys: String, CodingKey {
        case id = "courtId"
        case name, address, notes, bookingUrl, bookingNote, active, latitude, longitude, placeId
    }
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        let editing = id != nil
        func clearable<T: Encodable>(_ value: T?, _ key: CodingKeys) throws {
            if let value { try container.encode(value, forKey: key) } else if editing { try container.encodeNil(forKey: key) }
        }
        try container.encodeIfPresent(id, forKey: .id)
        try container.encode(name, forKey: .name)
        try clearable(address, .address)
        try clearable(notes, .notes)
        try clearable(bookingUrl, .bookingUrl)
        try clearable(bookingNote, .bookingNote)
        try container.encodeIfPresent(active, forKey: .active)
        try container.encodeIfPresent(latitude, forKey: .latitude)
        try container.encodeIfPresent(longitude, forKey: .longitude)
        try container.encodeIfPresent(placeId, forKey: .placeId)
    }
}

public struct CourtIdInput: Encodable, Sendable {
    public let courtId: String
    public init(courtId: String) { self.courtId = courtId }
}

public struct ChangeCourtInput: Encodable, Sendable {
    public let courtId: String
    public let active: Bool
    public init(courtId: String, active: Bool) { self.courtId = courtId; self.active = active }
}

extension Call where Input == ChangeCourtInput, Output == Court { public static var changeCourt: Self { .init(.changeCourt) } }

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

public struct ChangePackageInput: Encodable, Sendable {
    public let packageId: String
    public let active: Bool
    public init(packageId: String, active: Bool) { self.packageId = packageId; self.active = active }
}

extension Call where Input == ChangePackageInput, Output == OwnPackage { public static var changePackage: Self { .init(.changePackage) } }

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

extension Call where Input == NoInput, Output == ProviderSettings { public static var getCoachSettings: Self { .init(.getCoachSettings) } }
extension Call where Input == SessionsListInput, Output == [SessionView] { public static var listCoachSessions: Self { .init(.listCoachSessions) } }
extension Call where Input == SessionIdInput, Output == SessionView { public static var getCoachSession: Self { .init(.getCoachSession) } }
extension Call where Input == SessionIdInput, Output == [RosterEntry] { public static var getRoster: Self { .init(.getRoster) } }
extension Call where Input == UpdateSessionInput, Output == Notified { public static var updateSession: Self { .init(.updateSession) } }
extension Call where Input == UpdateSessionInput, Output == UpdatePreview { public static var previewSessionUpdate: Self { .init(.previewSessionUpdate) } }
extension Call where Input == UpdateSessionInput, Output == MovePreview { public static var previewMoveSession: Self { .init(.previewMoveSession) } }
extension Call where Input == UpdateSessionInput, Output == Notified { public static var moveSession: Self { .init(.moveSession) } }
extension Call where Input == BookingInput, Output == AdmitResult { public static var admitBooking: Self { .init(.admitBooking) } }
extension Call where Input == CancelSessionInput, Output == DayCancelled { public static var cancelSession: Self { .init(.cancelSession) } }

public struct RemoveSeriesInput: Encodable, Sendable {
    public let sessionId: String
    public init(sessionId: String) { self.sessionId = sessionId }
}

public struct RemoveSeriesResult: Decodable, Sendable, Equatable {
    public let cancelledIds: [String]?
}

extension Call where Input == RemoveSeriesInput, Output == RemoveSeriesResult { public static var removeSessionSeries: Self { .init(.removeSessionSeries) } }
extension Call where Input == CancelDayInput, Output == DayCancelled { public static var cancelLessonsOnDay: Self { .init(.cancelLessonsOnDay) } }
extension Call where Input == DayInput, Output == DayCancelPreview { public static var previewCancelDay: Self { .init(.previewCancelDay) } }
extension Call where Input == CancelDayInput, Output == DayCancelDone { public static var cancelDay: Self { .init(.cancelDay) } }
extension Call where Input == PostDayPlanInput, Output == Notified { public static var postDayPlan: Self { .init(.postDayPlan) } }
extension Call where Input == SetFocusInput, Output == FocusView { public static var setSessionSkills: Self { .init(.setSessionSkills) } }
extension Call where Input == AddPlayerInput, Output == PlayersAdded { public static var addPlayerToSession: Self { .init(.addPlayerToSession) } }
extension Call where Input == BookingInput, Output == Answered { public static var approveBooking: Self { .init(.approveBooking) } }
extension Call where Input == BookingInput, Output == Answered { public static var declineBooking: Self { .init(.declineBooking) } }
extension Call where Input == BookingInput, Output == Ignored { public static var waiveBookingFee: Self { .init(.waiveBookingFee) } }
extension Call where Input == AttendanceInput, Output == Ignored { public static var setAttendance: Self { .init(.setAttendance) } }
extension Call where Input == NoInput, Output == [Offering] { public static var listWeeklySeries: Self { .init(.listWeeklySeries) } }
extension Call where Input == OfferingIdInput, Output == Offering { public static var getOffering: Self { .init(.getOffering) } }
extension Call where Input == OfferingInput, Output == OfferingSaved {
    public static var createOffering: Self { .init(.createOffering) }
    public static var updateOffering: Self { .init(.updateOffering) }
    public static var moveOffering: Self { .init(.moveOffering) }
}
extension Call where Input == OfferingInput, Output == MovePreview { public static var previewMoveOffering: Self { .init(.previewMoveOffering) } }
extension Call where Input == OfferingMoveInput, Output == Notified { public static var moveOffering: Self { .init(.moveOffering) } }
extension Call where Input == OfferingMoveInput, Output == MovePreview { public static var previewMoveOffering: Self { .init(.previewMoveOffering) } }
extension Call where Input == ArchiveInput, Output == SeriesStopped { public static var stopOffering: Self { .init(.stopOffering) } }
extension Call where Input == ClientsListInput, Output == [Client] { public static var listClients: Self { .init(.listClients) } }
extension Call where Input == ClientsListInput, Output == [Client] { public static var searchClients: Self { .init(.searchClients) } }
extension Call where Input == NoInput, Output == [Invite] { public static var listClientInvites: Self { .init(.listClientInvites) } }
extension Call where Input == ImportInvitesInput, Output == ImportResult { public static var addClientInvites: Self { .init(.addClientInvites) } }
extension Call where Input == InviteIdInput, Output == Ignored { public static var removeClientInvite: Self { .init(.removeClientInvite) } }
extension Call where Input == PreviewImportInput, Output == ImportPreview { public static var previewClientInvites: Self { .init(.previewClientInvites) } }
extension Call where Input == ClientNotesInput, Output == Ignored { public static var updateClient: Self { .init(.updateClient) } }
extension Call where Input == MoneyInput, Output == MoneySummary { public static var getMoneySummary: Self { .init(.getMoneySummary) } }
extension Call where Input == NoInput, Output == PlanInfo { public static var getPlan: Self { .init(.getPlan) } }
extension Call where Input == NoInput, Output == [SoldPackage] { public static var listSoldCredits: Self { .init(.listSoldCredits) } }
extension Call where Input == NoInput, Output == [OwnPackage] { public static var listPackages: Self { .init(.listPackages) } }
extension Call where Input == PackageInput, Output == Ignored { public static var addPackage: Self { .init(.addPackage) } }
extension Call where Input == PackageIdInput, Output == Ignored { public static var removePackage: Self { .init(.removePackage) } }
extension Call where Input == NoInput, Output == MyPayments { public static var listPayments: Self { .init(.listPayments) } }
extension Call where Input == NoInput, Output == AccountDetails { public static var getAccount: Self { .init(.getAccount) } }
extension Call where Input == AccountUpdateInput, Output == Ignored { public static var updateAccount: Self { .init(.updateAccount) } }
extension Call where Input == AccountPatchInput, Output == Ignored { public static var updateAccount: Self { .init(.updateAccount) } }
extension Call where Input == SuggestUsernameInput, Output == SuggestedUsername { public static var suggestUsername: Self { .init(.suggestUsername) } }
extension Call where Input == PhotoSetInput, Output == PhotoSaved { public static var setMyPhoto: Self { .init(.setMyPhoto) } }
extension Call where Input == PhotoSetInput, Output == PhotoSaved { public static var setPlayerPhoto: Self { .init(.setPlayerPhoto) } }
extension Call where Input == PhotoRemoveInput, Output == PhotoSaved { public static var removeMyPhoto: Self { .init(.removeMyPhoto) } }
extension Call where Input == PhotoRemoveInput, Output == PhotoSaved { public static var removePlayerPhoto: Self { .init(.removePlayerPhoto) } }
extension Call where Input == OfferingsAllInput, Output == AllOfferings { public static var listOfferings: Self { .init(.listOfferings) } }
extension Call where Input == DeleteAccountInput, Output == Ignored { public static var deleteAccount: Self { .init(.deleteAccount) } }
extension Call where Input == ProviderSetupInput, Output == Ignored { public static var setUpCoaching: Self { .init(.setUpCoaching) } }
extension Call where Input == ProviderUpdateInput, Output == Ignored { public static var updateCoachSettings: Self { .init(.updateCoachSettings) } }
extension Call where Input == NoInput, Output == [Court] { public static var listCourts: Self { .init(.listCourts) } }
extension Call where Input == CourtInput, Output == Court { public static var addCourt: Self { .init(.addCourt) } }
extension Call where Input == CourtInput, Output == Court { public static var changeCourt: Self { .init(.changeCourt) } }
extension Call where Input == CourtIdInput, Output == Ignored { public static var removeCourt: Self { .init(.removeCourt) } }
extension Call where Input == CourtsReorderInput, Output == [Court] { public static var orderCourts: Self { .init(.orderCourts) } }
extension Call where Input == SafetyInput, Output == Ignored { public static var submitSafetyCheck: Self { .init(.submitSafetyCheck) } }
extension Call where Input == NoInput, Output == HostedLink { public static var connectPayouts: Self { .init(.connectPayouts) } }
extension Call where Input == NoInput, Output == PayoutStatus { public static var refreshPayouts: Self { .init(.refreshPayouts) } }
extension Call where Input == NoInput, Output == PayoutStatus { public static var disconnectPayouts: Self { .init(.disconnectPayouts) } }
