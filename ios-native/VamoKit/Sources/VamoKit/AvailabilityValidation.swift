import Foundation

struct WireSpanFields {
    let start: StrictInstant
    let end: StrictInstant
    let startOffset: Int?
    let endOffset: Int?
}

struct WireFragment: Decodable, Sendable {
    let fragmentId: String
    let startsAt: WireInstantField
    let endsAt: WireInstantField
    let startTime: String
    let endTime: String
    let startOffset: WireOffsetField?
    let endOffset: WireOffsetField?
    let clipped: Bool
    let bookable: Bool
}

struct WireSource: Decodable, Sendable {
    let startsAt: WireInstantField
    let endsAt: WireInstantField
    let startTime: String
    let endTime: String
    let startOffset: WireOffsetField?
    let endOffset: WireOffsetField?
}

struct WireCourt: Decodable, Sendable {
    let intent: String
    let state: String
    let id: String?
    let name: String?
}

struct WireOccurrence: Decodable, Sendable {
    let key: String
    let ruleRef: String?
    let recurrence: String
    let collapsed: Bool
    let source: WireSource
    let court: WireCourt
    let fragments: [WireFragment]
}

struct WireBusy: Decodable, Sendable {
    let id: String
    let weekly: Bool
    let startsAt: WireInstantField
    let endsAt: WireInstantField
    let startsBeforeDay: Bool
    let endsAfterDay: Bool
    let startOffset: WireOffsetField?
    let endOffset: WireOffsetField?
}

struct WireOccupied: Decodable, Sendable {
    let startsAt: WireInstantField
    let endsAt: WireInstantField
    let startsBeforeDay: Bool
    let endsAfterDay: Bool
    let startOffset: WireOffsetField?
    let endOffset: WireOffsetField?
}

struct WireDay: Sendable {
    let date: String
    let weekday: Int
    let past: Bool
    let state: String
    let unknownBecause: String?
    let startsAt: StrictInstant
    let endsAt: StrictInstant
    let writable: Bool?
    let blockable: Bool?
    let occurrences: [WireOccurrence]
    let busy: [WireBusy]
    let occupied: [WireOccupied]
}

enum WireDayOutcome: Decodable, Sendable {
    case day(WireDay)
    case unreadable(date: String?)

    private enum Keys: String, CodingKey { case date, weekday, past, state, unknownBecause, startsAt, endsAt, writable, blockable, occurrences, busy, occupied }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let date = (try? c.decodeIfPresent(String.self, forKey: .date)) ?? nil
        do {
            let state = try c.decode(String.self, forKey: .state)
            let known = state == "known"
            let day = WireDay(
                date: try c.decode(String.self, forKey: .date),
                weekday: try c.decode(Int.self, forKey: .weekday),
                past: try c.decode(Bool.self, forKey: .past),
                state: state,
                unknownBecause: (try? c.decodeIfPresent(String.self, forKey: .unknownBecause)) ?? nil,
                startsAt: try c.decode(WireInstantField.self, forKey: .startsAt).instant,
                endsAt: try c.decode(WireInstantField.self, forKey: .endsAt).instant,
                writable: (try? c.decodeIfPresent(Bool.self, forKey: .writable)) ?? nil,
                blockable: (try? c.decodeIfPresent(Bool.self, forKey: .blockable)) ?? nil,
                occurrences: known ? try c.decode([WireOccurrence].self, forKey: .occurrences) : [],
                busy: known ? try c.decode([WireBusy].self, forKey: .busy) : [],
                occupied: known ? try c.decode([WireOccupied].self, forKey: .occupied) : [])
            self = .day(day)
        } catch {
            self = .unreadable(date: date)
        }
    }
}

enum AvailabilityValidator {
    static func state(for outcome: WireDayOutcome, timezone: String) -> AvailabilityDayState {
        switch outcome {
        case .unreadable(let date): return .invalid(date: date, .unreadable)
        case .day(let day): return validate(day, timezone: timezone)
        }
    }

    private static func validate(_ day: WireDay, timezone: String) -> AvailabilityDayState {
        guard TimeZone(identifier: timezone) != nil else { return .invalid(date: day.date, .timezone) }
        guard let civil = CivilDate.parse(day.date) else { return .invalid(date: day.date, .date) }
        let serial = StrictInstant.daysFromCivil(year: civil.year, month: civil.month, day: civil.day)
        let weekday = ((serial % 7) + 11) % 7
        guard day.weekday == weekday else { return .invalid(date: day.date, .weekday) }
        guard let frame = DayFrame.make(date: day.date, timeZoneId: timezone) else { return .invalid(date: day.date, .date) }
        guard frame.isSupported else { return .invalid(date: day.date, .unsupportedFrame(minutes: frame.lengthMinutes)) }
        guard day.startsAt.date == frame.start, day.endsAt.date == frame.end else { return .invalid(date: day.date, .dayBounds) }
        switch day.state {
        case "unknown":
            return .unknown(date: day.date, because: AvailabilityUnknownReason(day.unknownBecause))
        case "known":
            return knownDay(day, frame: frame, zone: TimeZone(identifier: timezone)!)
        default:
            return .invalid(date: day.date, .stateUnrecognized(day.state))
        }
    }

    private static func ambiguous(_ instant: Date, frame: DayFrame) -> Bool {
        if case .fallBack(_, let first, let end) = frame.kind { return instant >= first && instant < end }
        return false
    }

    private static func offset(_ attested: WireOffsetField?, at instant: Date, frame: DayFrame, zone: TimeZone) -> (value: Int?, problem: String?) {
        let isAmbiguous = ambiguous(instant, frame: frame)
        guard let attested else { return isAmbiguous ? (nil, "missing attested offset") : (nil, nil) }
        guard isAmbiguous else { return (nil, "offset outside the repeated hour") }
        guard zone.secondsFromGMT(for: instant) == attested.seconds else { return (nil, "offset does not match the provider zone") }
        return (attested.seconds, nil)
    }

    private static func knownDay(_ day: WireDay, frame: DayFrame, zone: TimeZone) -> AvailabilityDayState {
        func fail(_ reason: AvailabilityInvalid) -> AvailabilityDayState { .invalid(date: day.date, reason) }
        var occurrences: [AvailabilityOccurrence] = []
        for wire in day.occurrences {
            guard let recurrence = AvailabilityRecurrence(rawValue: wire.recurrence) else { return fail(.structure("recurrence")) }
            guard let intent = AvailabilityCourt.Intent(rawValue: wire.court.intent), let courtState = AvailabilityCourt.State(rawValue: wire.court.state) else { return fail(.structure("court")) }
            if courtState == .resolved, wire.court.id == nil { return fail(.structure("resolved court without id")) }
            if courtState != .resolved, wire.court.id != nil { return fail(.structure("unresolved court with id")) }
            if wire.key.isEmpty { return fail(.structure("key")) }
            let sourceForward = wire.source.endsAt.instant.date > wire.source.startsAt.instant.date
            if wire.collapsed {
                guard !sourceForward, wire.fragments.isEmpty else { return fail(.span("collapsed source")) }
            } else {
                guard sourceForward else { return fail(.span("source")) }
            }
            let sourceStart = offset(wire.source.startOffset, at: wire.source.startsAt.instant.date, frame: frame, zone: zone)
            let sourceEnd = offset(wire.source.endOffset, at: wire.source.endsAt.instant.date, frame: frame, zone: zone)
            if let problem = sourceStart.problem ?? sourceEnd.problem { return fail(.offsets("source: \(problem)")) }
            var fragments: [AvailabilityFragment] = []
            for fragment in wire.fragments {
                let start = fragment.startsAt.instant.date, end = fragment.endsAt.instant.date
                guard end > start else { return fail(.span("fragment reversed")) }
                guard start >= frame.start, end <= frame.end else { return fail(.span("fragment outside the day")) }
                let a = offset(fragment.startOffset, at: start, frame: frame, zone: zone)
                let b = offset(fragment.endOffset, at: end, frame: frame, zone: zone)
                if let problem = a.problem ?? b.problem { return fail(.offsets("fragment: \(problem)")) }
                fragments.append(AvailabilityFragment(fragmentId: fragment.fragmentId, start: start, end: end, startTime: fragment.startTime, endTime: fragment.endTime,
                                                       startOffset: a.value, endOffset: b.value, clipped: fragment.clipped, bookable: fragment.bookable))
            }
            let sorted = fragments.sorted { $0.start < $1.start }
            for index in sorted.indices.dropFirst() where sorted[index].start < sorted[index - 1].end { return fail(.span("overlapping fragments")) }
            occurrences.append(AvailabilityOccurrence(
                key: wire.key, ruleRef: wire.ruleRef, recurrence: recurrence, collapsed: wire.collapsed,
                source: AvailabilitySource(start: wire.source.startsAt.instant.date, end: wire.source.endsAt.instant.date, startTime: wire.source.startTime, endTime: wire.source.endTime,
                                           startOffset: sourceStart.value, endOffset: sourceEnd.value),
                court: AvailabilityCourt(intent: intent, state: courtState, id: wire.court.id, name: wire.court.name), fragments: fragments))
        }
        let allFragments = occurrences.flatMap(\.fragments).sorted { $0.start < $1.start }
        for index in allFragments.indices.dropFirst() where allFragments[index].start < allFragments[index - 1].end { return fail(.span("overlapping fragments across occurrences")) }

        var busy: [AvailabilityBusy] = []
        for wire in day.busy {
            let start = wire.startsAt.instant.date, end = wire.endsAt.instant.date
            guard end > start, end > frame.start, start < frame.end else { return fail(.span("busy")) }
            guard wire.startsBeforeDay == (start < frame.start), wire.endsAfterDay == (end > frame.end) else { return fail(.flags("busy")) }
            let a = offset(wire.startOffset, at: start, frame: frame, zone: zone), b = offset(wire.endOffset, at: end, frame: frame, zone: zone)
            if let problem = a.problem ?? b.problem { return fail(.offsets("busy: \(problem)")) }
            busy.append(AvailabilityBusy(id: wire.id, weekly: wire.weekly, start: start, end: end, startsBeforeDay: wire.startsBeforeDay, endsAfterDay: wire.endsAfterDay, startOffset: a.value, endOffset: b.value))
        }
        var occupied: [AvailabilityOccupied] = []
        for wire in day.occupied {
            let start = wire.startsAt.instant.date, end = wire.endsAt.instant.date
            guard end > start, end > frame.start, start < frame.end else { return fail(.span("occupied")) }
            guard wire.startsBeforeDay == (start < frame.start), wire.endsAfterDay == (end > frame.end) else { return fail(.flags("occupied")) }
            let a = offset(wire.startOffset, at: start, frame: frame, zone: zone), b = offset(wire.endOffset, at: end, frame: frame, zone: zone)
            if let problem = a.problem ?? b.problem { return fail(.offsets("occupied: \(problem)")) }
            occupied.append(AvailabilityOccupied(start: start, end: end, startsBeforeDay: wire.startsBeforeDay, endsAfterDay: wire.endsAfterDay, startOffset: a.value, endOffset: b.value))
        }
        return .known(AvailabilityKnownDay(date: day.date, weekday: day.weekday, past: day.past, frame: frame, writable: day.writable, blockable: day.blockable, occurrences: occurrences, busy: busy, occupied: occupied))
    }
}
