import Foundation

public enum AvailabilityRole: String, Sendable, Equatable, Hashable { case `private`, hitting }

public enum AvailabilityRecurrence: String, Sendable, Equatable, Hashable { case weekly, once }

public struct AvailabilityCourt: Sendable, Equatable {
    public enum Intent: String, Sendable, Equatable { case `default`, explicit }
    public enum State: String, Sendable, Equatable {
        case resolved, unavailable
        case noneListed = "none_listed"
    }

    public let intent: Intent
    public let state: State
    public let id: String?
    public let name: String?
}

public struct AvailabilityFragment: Sendable, Equatable, Identifiable {
    public let fragmentId: String
    public let start: Date
    public let end: Date
    public let startTime: String
    public let endTime: String
    public let startOffset: Int?
    public let endOffset: Int?
    public let clipped: Bool
    public let bookable: Bool
    public var id: String { fragmentId }
}

public struct AvailabilitySource: Sendable, Equatable {
    public let start: Date
    public let end: Date
    public let startTime: String
    public let endTime: String
    public let startOffset: Int?
    public let endOffset: Int?
}

public struct AvailabilityOccurrence: Sendable, Equatable, Identifiable {
    public let key: String
    public let ruleRef: String?
    public let recurrence: AvailabilityRecurrence
    public let collapsed: Bool
    public let source: AvailabilitySource
    public let court: AvailabilityCourt
    public let fragments: [AvailabilityFragment]
    public var id: String { key }
}

public struct AvailabilityBusy: Sendable, Equatable, Identifiable {
    public let id: String
    public let weekly: Bool
    public let start: Date
    public let end: Date
    public let startsBeforeDay: Bool
    public let endsAfterDay: Bool
    public let startOffset: Int?
    public let endOffset: Int?
}

public struct AvailabilityOccupied: Sendable, Equatable {
    public let start: Date
    public let end: Date
    public let startsBeforeDay: Bool
    public let endsAfterDay: Bool
    public let startOffset: Int?
    public let endOffset: Int?
}

public enum AvailabilityUnknownReason: Sendable, Equatable {
    case lengthMissing, roleRequired, rulesOverlap, timeOffClockChange
    case unspecified
    case unrecognized(String)

    init(_ wire: String?) {
        switch wire {
        case "length_missing": self = .lengthMissing
        case "role_required": self = .roleRequired
        case "rules_overlap": self = .rulesOverlap
        case "time_off_clock_change": self = .timeOffClockChange
        case nil: self = .unspecified
        case let other?: self = .unrecognized(other)
        }
    }
}

public struct AvailabilityKnownDay: Sendable, Equatable, Identifiable {
    public let date: String
    public let weekday: Int
    public let past: Bool
    public let frame: DayFrame
    public let writable: Bool?
    public let blockable: Bool?
    public let occurrences: [AvailabilityOccurrence]
    public let busy: [AvailabilityBusy]
    public let occupied: [AvailabilityOccupied]
    public var id: String { date }
}

public enum AvailabilityInvalid: Sendable, Equatable {
    case unreadable
    case timezone
    case date
    case weekday
    case unsupportedFrame(minutes: Int)
    case dayBounds
    case stateUnrecognized(String)
    case span(String)
    case flags(String)
    case offsets(String)
    case structure(String)
}

public enum AvailabilityDayState: Sendable, Equatable {
    case known(AvailabilityKnownDay)
    case unknown(date: String, because: AvailabilityUnknownReason)
    case invalid(date: String?, AvailabilityInvalid)

    public var date: String? {
        switch self {
        case .known(let day): day.date
        case .unknown(let date, _): date
        case .invalid(let date, _): date
        }
    }
}

public struct AvailabilityPrerequisite: Sendable, Equatable {
    public enum Reason: Sendable, Equatable {
        case lengthMissing, roleRequired
        case other(String)
    }

    public let reason: Reason
    public let role: AvailabilityRole?
}

public struct AvailabilityMinimum: Sendable, Equatable {
    public let role: AvailabilityRole?
    public let minutes: Int?
    public let privateMinutes: Int?
    public let hittingMinutes: Int?
}

public struct AvailabilityCourts: Sendable, Equatable {
    public enum State: String, Sendable, Equatable {
        case known
        case confirmedEmpty = "confirmed_empty"
    }

    public struct Entry: Sendable, Equatable, Identifiable {
        public let id: String
        public let name: String
    }

    public let state: State
    public let list: [Entry]
}

public struct AvailabilityCapability: Sendable, Equatable {
    public let allowed: Bool
    public let blockedBy: [String]

    public static let closed = AvailabilityCapability(allowed: false, blockedBy: [])
}

public struct AvailabilityCapabilities: Sendable, Equatable {
    public let create: AvailabilityCapability
    public let edit: AvailabilityCapability
    public let remove: AvailabilityCapability
    public let block: AvailabilityCapability
}

public struct AvailabilityRead: Decodable, Sendable, Equatable {
    public let timezone: String
    public let asOf: Date
    public let revision: Int64?
    public let role: AvailabilityRole?
    public let prerequisite: AvailabilityPrerequisite?
    public let minimum: AvailabilityMinimum
    public let gapMinutes: Int
    public let courts: AvailabilityCourts
    public let capabilities: AvailabilityCapabilities
    public let days: [AvailabilityDayState]

    private enum Keys: String, CodingKey { case timezone, asOf, revision, role, prerequisite, minimum, gapMinutes, courts, capabilities, days }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let zoneId = try c.decode(String.self, forKey: .timezone)
        timezone = zoneId
        let asOfText = try c.decode(String.self, forKey: .asOf)
        guard let parsedAsOf = StrictInstant.parse(asOfText) else { throw DecodingError.dataCorruptedError(forKey: .asOf, in: c, debugDescription: "asOf") }
        asOf = parsedAsOf.date
        revision = (try? c.decodeIfPresent(Int64.self, forKey: .revision)) ?? nil
        role = ((try? c.decodeIfPresent(String.self, forKey: .role)) ?? nil).flatMap(AvailabilityRole.init(rawValue:))
        prerequisite = try Self.decodePrerequisite(c)
        minimum = try Self.decodeMinimum(c)
        gapMinutes = try c.decode(Int.self, forKey: .gapMinutes)
        courts = try Self.decodeCourts(c)
        capabilities = Self.decodeCapabilities(c)
        let outcomes = try c.decode([WireDayOutcome].self, forKey: .days)
        days = outcomes.map { AvailabilityValidator.state(for: $0, timezone: zoneId) }
    }

    public func state(for date: String) -> AvailabilityDayState? { days.first { $0.date == date } }

    private static func decodePrerequisite(_ c: KeyedDecodingContainer<Keys>) throws -> AvailabilityPrerequisite? {
        guard c.contains(.prerequisite), (try? c.decodeNil(forKey: .prerequisite)) != true else { return nil }
        struct Wire: Decodable { let step: String?; let reason: String?; let role: String? }
        guard let wire = try? c.decode(Wire.self, forKey: .prerequisite) else { return AvailabilityPrerequisite(reason: .other("unreadable"), role: nil) }
        let reason: AvailabilityPrerequisite.Reason = switch wire.reason {
        case "length_missing": .lengthMissing
        case "role_required": .roleRequired
        default: .other(wire.reason ?? "unspecified")
        }
        return AvailabilityPrerequisite(reason: reason, role: wire.role.flatMap(AvailabilityRole.init(rawValue:)))
    }

    private static func decodeMinimum(_ c: KeyedDecodingContainer<Keys>) throws -> AvailabilityMinimum {
        struct Wire: Decodable { let role: String?; let minutes: Int?; let privateMinutes: Int?; let hittingMinutes: Int? }
        let wire = try c.decode(Wire.self, forKey: .minimum)
        return AvailabilityMinimum(role: wire.role.flatMap(AvailabilityRole.init(rawValue:)), minutes: wire.minutes, privateMinutes: wire.privateMinutes, hittingMinutes: wire.hittingMinutes)
    }

    private static func decodeCourts(_ c: KeyedDecodingContainer<Keys>) throws -> AvailabilityCourts {
        struct Wire: Decodable {
            struct Entry: Decodable { let id: String; let name: String }
            let state: String
            let list: [Entry]
        }
        let wire = try c.decode(Wire.self, forKey: .courts)
        guard let state = AvailabilityCourts.State(rawValue: wire.state) else { throw DecodingError.dataCorruptedError(forKey: .courts, in: c, debugDescription: "courts.state") }
        return AvailabilityCourts(state: state, list: wire.list.map { AvailabilityCourts.Entry(id: $0.id, name: $0.name) })
    }

    private static func decodeCapabilities(_ c: KeyedDecodingContainer<Keys>) -> AvailabilityCapabilities {
        struct Wire: Decodable {
            struct Capability: Decodable { let allowed: Bool; let blockedBy: [String]? }
            let create: Capability?
            let edit: Capability?
            let remove: Capability?
            let block: Capability?
        }
        func capability(_ wire: Wire.Capability?) -> AvailabilityCapability {
            guard let wire else { return .closed }
            return AvailabilityCapability(allowed: wire.allowed, blockedBy: wire.blockedBy ?? [])
        }
        let wire = (try? c.decode(Wire.self, forKey: .capabilities)) ?? Wire(create: nil, edit: nil, remove: nil, block: nil)
        return AvailabilityCapabilities(create: capability(wire.create), edit: capability(wire.edit), remove: capability(wire.remove), block: capability(wire.block))
    }

    public init(timezone: String, asOf: Date, revision: Int64?, role: AvailabilityRole?, prerequisite: AvailabilityPrerequisite?, minimum: AvailabilityMinimum, gapMinutes: Int,
                courts: AvailabilityCourts, capabilities: AvailabilityCapabilities, days: [AvailabilityDayState]) {
        self.timezone = timezone; self.asOf = asOf; self.revision = revision; self.role = role; self.prerequisite = prerequisite; self.minimum = minimum
        self.gapMinutes = gapMinutes; self.courts = courts; self.capabilities = capabilities; self.days = days
    }
}

public struct AvailabilityInput: Encodable, Sendable, Equatable {
    public let from: String
    public let to: String
    public let role: AvailabilityRole?

    public init(from: String, to: String, role: AvailabilityRole?) { self.from = from; self.to = to; self.role = role }

    private enum Keys: String, CodingKey { case from, to, role }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(from, forKey: .from)
        try c.encode(self.to, forKey: .to)
        if let role { try c.encode(role.rawValue, forKey: .role) }
    }
}

extension Command where Input == AvailabilityInput, Output == AvailabilityRead { public static var availabilityDays: Self { .init("availability.days") } }

struct WireInstantField: Decodable, Sendable {
    let instant: StrictInstant

    init(from decoder: Decoder) throws {
        let text = try decoder.singleValueContainer().decode(String.self)
        guard let parsed = StrictInstant.parse(text), parsed.offsetSeconds == 0, parsed.date.timeIntervalSince1970.truncatingRemainder(dividingBy: 60) == 0 else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "instant"))
        }
        instant = parsed
    }
}

struct WireOffsetField: Decodable, Sendable {
    let seconds: Int

    init(from decoder: Decoder) throws {
        let text = try decoder.singleValueContainer().decode(String.self)
        guard let seconds = Self.parse(text) else { throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "offset")) }
        self.seconds = seconds
    }

    static func parse(_ text: String) -> Int? {
        let bytes = Array(text.utf8)
        guard bytes.count == 6, bytes[0] == 43 || bytes[0] == 45, bytes[3] == 58 else { return nil }
        func two(_ a: UInt8, _ b: UInt8) -> Int? { a >= 48 && a <= 57 && b >= 48 && b <= 57 ? Int(a - 48) * 10 + Int(b - 48) : nil }
        guard let hours = two(bytes[1], bytes[2]), let minutes = two(bytes[4], bytes[5]), hours <= 23, minutes <= 59 else { return nil }
        return (bytes[0] == 43 ? 1 : -1) * (hours * 3600 + minutes * 60)
    }
}
