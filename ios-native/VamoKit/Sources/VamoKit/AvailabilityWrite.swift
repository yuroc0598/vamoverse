import Foundation

public enum AvailabilityWriteScope: String, Sendable, Equatable, Encodable {
    case once
    case everyWeek = "every_week"
}

public enum AvailabilityCourtChoice: Sendable, Equatable, Encodable {
    case defaultCourt
    case explicit(String)

    private enum Keys: String, CodingKey { case mode, courtId }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case .defaultCourt:
            try c.encode("default", forKey: .mode)
        case .explicit(let id):
            try c.encode("explicit", forKey: .mode)
            try c.encode(id, forKey: .courtId)
        }
    }
}

public struct AvailabilityRange: Sendable, Equatable, Encodable {
    public let from: String
    public let to: String
    public init(from: String, to: String) { self.from = from; self.to = to }
}

public struct UTCSpan: Sendable, Equatable, Encodable {
    public let startsAt: Date
    public let endsAt: Date

    public init(startsAt: Date, endsAt: Date) { self.startsAt = startsAt; self.endsAt = endsAt }

    private enum Keys: String, CodingKey { case startsAt, endsAt }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(UTCInstantText.string(startsAt), forKey: .startsAt)
        try c.encode(UTCInstantText.string(endsAt), forKey: .endsAt)
    }
}

public enum UTCInstantText {
    public static func string(_ instant: Date) -> String {
        let millis = Int64((instant.timeIntervalSince1970 * 1000).rounded())
        let seconds = millis >= 0 ? millis / 1000 : -((-millis + 999) / 1000)
        let fraction = Int(millis - seconds * 1000)
        let days = Int(seconds >= 0 ? seconds / 86_400 : -((-seconds + 86_399) / 86_400))
        let inDay = Int(seconds - Int64(days) * 86_400)
        let civil = CivilDate.add("1970-01-01", days: days) ?? "1970-01-01"
        return String(format: "%@T%02d:%02d:%02d.%03dZ", civil, inDay / 3600, (inDay % 3600) / 60, inDay % 60, fraction)
    }
}

public struct AvailabilityAddInput: Encodable, Sendable, Equatable {
    public let date: String
    public let startsAt: Date
    public let endsAt: Date
    public let recurrence: AvailabilityRecurrence
    public let court: AvailabilityCourtChoice
    public let revision: Int64
    public let role: AvailabilityRole?
    public let range: AvailabilityRange?

    public init(date: String, startsAt: Date, endsAt: Date, recurrence: AvailabilityRecurrence, court: AvailabilityCourtChoice, revision: Int64, role: AvailabilityRole?, range: AvailabilityRange? = nil) {
        self.date = date; self.startsAt = startsAt; self.endsAt = endsAt; self.recurrence = recurrence; self.court = court; self.revision = revision; self.role = role; self.range = range
    }

    private enum Keys: String, CodingKey { case date, startsAt, endsAt, recurrence, court, revision, role, range }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(date, forKey: .date)
        try c.encode(UTCInstantText.string(startsAt), forKey: .startsAt)
        try c.encode(UTCInstantText.string(endsAt), forKey: .endsAt)
        try c.encode(recurrence.rawValue, forKey: .recurrence)
        try c.encode(court, forKey: .court)
        try c.encode(revision, forKey: .revision)
        if let role { try c.encode(role.rawValue, forKey: .role) }
        if let range { try c.encode(range, forKey: .range) }
    }
}

public struct AvailabilityEditInput: Encodable, Sendable, Equatable {
    public let occurrenceRef: String
    public let scope: AvailabilityWriteScope
    public let visible: UTCSpan
    public let next: UTCSpan
    public let court: AvailabilityCourtChoice
    public let revision: Int64
    public let role: AvailabilityRole?
    public let range: AvailabilityRange?

    public init(occurrenceRef: String, scope: AvailabilityWriteScope, visible: UTCSpan, next: UTCSpan, court: AvailabilityCourtChoice, revision: Int64, role: AvailabilityRole?, range: AvailabilityRange? = nil) {
        self.occurrenceRef = occurrenceRef; self.scope = scope; self.visible = visible; self.next = next; self.court = court; self.revision = revision; self.role = role; self.range = range
    }

    private enum Keys: String, CodingKey { case occurrenceRef, scope, visible, next, court, revision, role, range }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(occurrenceRef, forKey: .occurrenceRef)
        try c.encode(scope, forKey: .scope)
        try c.encode(visible, forKey: .visible)
        try c.encode(next, forKey: .next)
        try c.encode(court, forKey: .court)
        try c.encode(revision, forKey: .revision)
        if let role { try c.encode(role.rawValue, forKey: .role) }
        if let range { try c.encode(range, forKey: .range) }
    }
}

public struct AvailabilityRemoveInput: Encodable, Sendable, Equatable {
    public let occurrenceRef: String
    public let scope: AvailabilityWriteScope
    public let visible: UTCSpan
    public let revision: Int64
    public let role: AvailabilityRole?
    public let range: AvailabilityRange?

    public init(occurrenceRef: String, scope: AvailabilityWriteScope, visible: UTCSpan, revision: Int64, role: AvailabilityRole?, range: AvailabilityRange? = nil) {
        self.occurrenceRef = occurrenceRef; self.scope = scope; self.visible = visible; self.revision = revision; self.role = role; self.range = range
    }

    private enum Keys: String, CodingKey { case occurrenceRef, scope, visible, revision, role, range }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(occurrenceRef, forKey: .occurrenceRef)
        try c.encode(scope, forKey: .scope)
        try c.encode(visible, forKey: .visible)
        try c.encode(revision, forKey: .revision)
        if let role { try c.encode(role.rawValue, forKey: .role) }
        if let range { try c.encode(range, forKey: .range) }
    }
}

public struct AvailabilityBlockInput: Encodable, Sendable, Equatable {
    public let date: String
    public let startsAt: Date
    public let endsAt: Date
    public let recurrence: AvailabilityRecurrence
    public let until: String?
    public let note: String?
    public let revision: Int64
    public let role: AvailabilityRole?
    public let range: AvailabilityRange?

    public init(date: String, startsAt: Date, endsAt: Date, recurrence: AvailabilityRecurrence, until: String?, note: String?, revision: Int64, role: AvailabilityRole?, range: AvailabilityRange? = nil) {
        self.date = date; self.startsAt = startsAt; self.endsAt = endsAt; self.recurrence = recurrence; self.until = until; self.note = note; self.revision = revision; self.role = role; self.range = range
    }

    private enum Keys: String, CodingKey { case date, startsAt, endsAt, recurrence, until, note, revision, role, range }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(date, forKey: .date)
        try c.encode(UTCInstantText.string(startsAt), forKey: .startsAt)
        try c.encode(UTCInstantText.string(endsAt), forKey: .endsAt)
        try c.encode(recurrence.rawValue, forKey: .recurrence)
        if let until { try c.encode(until, forKey: .until) }
        if let note, !note.isEmpty { try c.encode(note, forKey: .note) }
        try c.encode(revision, forKey: .revision)
        if let role { try c.encode(role.rawValue, forKey: .role) }
        if let range { try c.encode(range, forKey: .range) }
    }
}

public struct AvailabilityWriteResult: Decodable, Sendable {
    public let unchanged: Bool
    public let revision: Int64?
    public let asOf: Date
    let outcomes: [WireDayOutcome]

    private enum Keys: String, CodingKey { case unchanged, revision, asOf, days }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        unchanged = try c.decode(Bool.self, forKey: .unchanged)
        revision = (try? c.decodeIfPresent(Int64.self, forKey: .revision)) ?? nil
        let asOfText = try c.decode(String.self, forKey: .asOf)
        guard let parsed = StrictInstant.parse(asOfText) else { throw DecodingError.dataCorruptedError(forKey: .asOf, in: c, debugDescription: "asOf") }
        asOf = parsed.date
        outcomes = try c.decode([WireDayOutcome].self, forKey: .days)
    }

    public func days(timezone: String) -> [AvailabilityDayState] { outcomes.map { AvailabilityValidator.state(for: $0, timezone: timezone) } }
}

extension Command where Input == AvailabilityAddInput, Output == AvailabilityWriteResult { public static var availabilityAdd: Self { .init("availability.add") } }
extension Command where Input == AvailabilityEditInput, Output == AvailabilityWriteResult { public static var availabilityEdit: Self { .init("availability.edit") } }
extension Command where Input == AvailabilityRemoveInput, Output == AvailabilityWriteResult { public static var availabilityRemove: Self { .init("availability.remove") } }
extension Command where Input == AvailabilityBlockInput, Output == AvailabilityWriteResult { public static var availabilityBlock: Self { .init("availability.block") } }

public struct CalendarRefusal: Sendable {
    public enum Field: String, Sendable, Equatable { case start, end, court, recurrence, until, none }

    public struct Overlap: Sendable, Equatable {
        public let startsAt: Date?
        public let endsAt: Date?
        public let date: String?
    }

    public enum Reason: Sendable, Equatable {
        case notMinuteAligned
        case endBeforeStart
        case belowMinimum(minutes: Int?, role: AvailabilityRole?)
        case startPassed
        case scopeUnsupported
        case foldUnrepresentable
        case boundaryOutsideDay
        case visibleOutsideSource
        case courtUnavailable(courtId: String?)
        case courtsNoneListed
        case lengthMissing
        case roleRequired
        case roleNotOffered
        case overlapsBusy(Overlap)
        case overlapsAvailable(Overlap)
        case overlapsBooked(Overlap)
        case untilTooEarly
        case weeklyClockChange
        case staleRevision
        case staleFragment
        case targetNotActiveOnDate
        case dayUnknown(AvailabilityUnknownReason)
        case rangeInvalid
        case unrecognized(String)
    }

    public enum Disposition: Sendable, Equatable {
        case inline(Field)
        case formLevel
        case staleNeedsReselect
        case setupPrerequisite
    }

    public let reason: Reason
    public let field: Field
    public let message: String
    public let status: Int
    public let revision: Int64?
    public let asOf: Date?
    let outcomes: [WireDayOutcome]?

    public init?(error: APIError) {
        guard case .object(let details)? = error.details, case .string(let rawReason)? = details["reason"] else { return nil }
        func string(_ key: String) -> String? { if case .string(let value)? = details[key] { value } else { nil } }
        func number(_ key: String) -> Double? { if case .number(let value)? = details[key] { value } else { nil } }
        func instant(_ key: String) -> Date? { string(key).flatMap(StrictInstant.parse)?.date }
        let overlap = Overlap(startsAt: instant("startsAt"), endsAt: instant("endsAt"), date: string("date"))
        switch rawReason {
        case "not_minute_aligned": reason = .notMinuteAligned
        case "end_before_start": reason = .endBeforeStart
        case "below_minimum": reason = .belowMinimum(minutes: number("minutes").map(Int.init), role: string("role").flatMap(AvailabilityRole.init(rawValue:)))
        case "start_passed": reason = .startPassed
        case "scope_unsupported": reason = .scopeUnsupported
        case "fold_unrepresentable": reason = .foldUnrepresentable
        case "boundary_outside_day": reason = .boundaryOutsideDay
        case "visible_outside_source": reason = .visibleOutsideSource
        case "court_unavailable": reason = .courtUnavailable(courtId: string("courtId"))
        case "courts_none_listed": reason = .courtsNoneListed
        case "length_missing": reason = .lengthMissing
        case "role_required": reason = .roleRequired
        case "role_not_offered": reason = .roleNotOffered
        case "overlaps_busy": reason = .overlapsBusy(overlap)
        case "overlaps_available": reason = .overlapsAvailable(overlap)
        case "overlaps_booked": reason = .overlapsBooked(overlap)
        case "until_too_early": reason = .untilTooEarly
        case "weekly_clock_change": reason = .weeklyClockChange
        case "stale_revision": reason = .staleRevision
        case "stale_fragment": reason = .staleFragment
        case "target_not_active_on_date": reason = .targetNotActiveOnDate
        case "day_unknown": reason = .dayUnknown(AvailabilityUnknownReason(string("unknownBecause")))
        case "range_invalid": reason = .rangeInvalid
        default: reason = .unrecognized(rawReason)
        }
        field = string("field").flatMap(Field.init(rawValue:)) ?? .none
        message = error.message
        status = error.status
        revision = number("revision").map(Int64.init)
        asOf = instant("asOf")
        if case .array(let days)? = details["days"], let data = try? JSONEncoder().encode(JSONValue.array(days)), let decoded = try? JSONDecoder().decode([WireDayOutcome].self, from: data) {
            outcomes = decoded
        } else {
            outcomes = nil
        }
    }

    public func refreshedDays(timezone: String) -> [AvailabilityDayState]? {
        outcomes.map { $0.map { AvailabilityValidator.state(for: $0, timezone: timezone) } }
    }

    public var disposition: Disposition {
        switch reason {
        case .staleRevision, .staleFragment, .targetNotActiveOnDate, .dayUnknown: return .staleNeedsReselect
        case .lengthMissing, .roleRequired: return .setupPrerequisite
        default: return field == .none ? .formLevel : .inline(field)
        }
    }
}
