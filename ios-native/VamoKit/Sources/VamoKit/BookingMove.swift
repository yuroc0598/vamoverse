import Foundation

public struct MoveTimeOption: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public let sessionId: String
    public let ref: String?
    public let startsAt: Date
    public let dayText: String
    public let timeText: String
    public let place: String?
    public let priceText: String?
    public let spotsText: String?
    public let freeCancelUntil: Date?
    public let chargeAt: Date?
    public let chargedAtOnce: Bool
    public var id: String { ref ?? sessionId }

    private enum Keys: String, CodingKey {
        case sessionId, ref, startsAt, dayText, timeText, place, priceText, spotsText, freeCancelUntil, chargeAt, chargedAtOnce
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        sessionId = (try? c.decodeIfPresent(String.self, forKey: .sessionId)) ?? ""
        ref = try? c.decodeIfPresent(String.self, forKey: .ref)
        startsAt = try c.decode(Date.self, forKey: .startsAt)
        dayText = try c.decode(String.self, forKey: .dayText)
        timeText = try c.decode(String.self, forKey: .timeText)
        place = try? c.decodeIfPresent(String.self, forKey: .place)
        priceText = try? c.decodeIfPresent(String.self, forKey: .priceText)
        spotsText = try? c.decodeIfPresent(String.self, forKey: .spotsText)
        freeCancelUntil = try? c.decodeIfPresent(Date.self, forKey: .freeCancelUntil)
        chargeAt = try? c.decodeIfPresent(Date.self, forKey: .chargeAt)
        chargedAtOnce = (try? c.decodeIfPresent(Bool.self, forKey: .chargedAtOnce)) ?? false
    }
}

public struct MoveAskCoach: Decodable, Sendable, Equatable {
    public let label: String
    public let draft: String
    public let providerId: String
    private enum Keys: String, CodingKey { case label, target, draft }
    private enum TargetKeys: String, CodingKey { case providerId }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        label = try c.decode(String.self, forKey: .label)
        draft = try c.decode(String.self, forKey: .draft)
        let t = try c.nestedContainer(keyedBy: TargetKeys.self, forKey: .target)
        providerId = try t.decode(String.self, forKey: .providerId)
    }
    public init(label: String, draft: String, providerId: String) {
        self.label = label
        self.draft = draft
        self.providerId = providerId
    }
}

public struct MoveTargetsPlace: Decodable, Sendable, Equatable {
    public let courtId: String
    public let name: String
}

public struct MoveTargetsCurrent: Decodable, Sendable, Equatable {
    public let freeCancelUntil: Date?
    public let chargeAt: Date?

    private enum Keys: String, CodingKey { case freeCancelUntil, chargeAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        freeCancelUntil = try? c.decodeIfPresent(Date.self, forKey: .freeCancelUntil)
        chargeAt = try? c.decodeIfPresent(Date.self, forKey: .chargeAt)
    }
}

public struct MoveTargetsResponse: Decodable, Sendable, Equatable {
    public let allowed: Bool
    public let reason: String?
    public let deadlineText: String?
    public let version: String?
    public let current: MoveTargetsCurrent?
    public let places: [MoveTargetsPlace]
    public let times: [MoveTimeOption]
    public let askCoach: MoveAskCoach

    private enum Keys: String, CodingKey {
        case allowed, reason, deadlineText, version, current, places, times, askCoach
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        allowed = try c.decode(Bool.self, forKey: .allowed)
        reason = try? c.decodeIfPresent(String.self, forKey: .reason)
        deadlineText = try? c.decodeIfPresent(String.self, forKey: .deadlineText)
        version = try? c.decodeIfPresent(String.self, forKey: .version)
        current = try? c.decodeIfPresent(MoveTargetsCurrent.self, forKey: .current)
        places = (try? c.decodeIfPresent([MoveTargetsPlace].self, forKey: .places)) ?? []
        times = (try? c.decodeIfPresent([MoveTimeOption].self, forKey: .times)) ?? []
        askCoach = try c.decode(MoveAskCoach.self, forKey: .askCoach)
    }
}

public struct FamilyMoveAskPlace: Encodable, Sendable, Equatable {
    public let courtId: String
    public init(courtId: String) { self.courtId = courtId }
}

public struct FamilyMoveAskInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let version: String
    public let time: String?
    public let place: FamilyMoveAskPlace?
    public let reasonKey: String
    public let note: String?
    public let ifDeclined: String
    public let supersedes: String?
    public init(bookingId: String, version: String, time: String? = nil, place: FamilyMoveAskPlace? = nil, reasonKey: String, note: String? = nil, ifDeclined: String, supersedes: String? = nil) {
        self.bookingId = bookingId; self.version = version
        self.time = time; self.place = place; self.reasonKey = reasonKey
        self.note = note; self.ifDeclined = ifDeclined; self.supersedes = supersedes
    }
}

public struct FamilyMoveRetractInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let version: String
    public init(changeId: String, version: String) {
        self.changeId = changeId; self.version = version
    }
}

public struct MoveBookingInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let sessionId: String
    public let token: String?
    public init(bookingId: String, sessionId: String, token: String? = nil) {
        self.bookingId = bookingId
        self.sessionId = sessionId
        self.token = token
    }
}

public struct MoveBookingResult: Decodable, Sendable, Equatable {
    public let booking: Booking
    public let message: String
    public let rescheduledFrom: String?
    public let rescheduledBy: String?
}

extension Call where Input == BookingInput, Output == MoveTargetsResponse { public static var listBookingMoveTargets: Self { .init(.listBookingMoveTargets) } }

extension Call where Input == MoveBookingInput, Output == MoveBookingResult { public static var moveBooking: Self { .init(.moveBooking) } }

extension Call where Input == FamilyMoveAskInput, Output == MoveCard { public static var createBookingMoveRequest: Self { .init(.createBookingMoveRequest) } }

extension Call where Input == FamilyMoveRetractInput, Output == MoveCard { public static var retractMoveRequest: Self { .init(.retractMoveRequest) } }


public enum BookingReschedule: Sendable {
    public static func coachFirst(_ name: String) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if let first = trimmed.split(separator: " ").first { return String(first) }
        return name
    }

    public static func canOffer(status: String, access: String, kind: String, ended: Bool, late: Bool?, movedByCoach: Bool? = nil) -> Bool {
        status == "confirmed" && access != "provider" && kind != "camp" && !ended && (late == false || movedByCoach == true)
    }

    public static func canOffer(detail: BookingDetail) -> Bool {
        canOffer(status: detail.booking.status, access: detail.access, kind: detail.session.kind,
                 ended: detail.session.ended ?? false, late: detail.cancelTerms?.late, movedByCoach: detail.booking.movedByCoach)
    }

    public static func childFirstName(playerName: String, bookingPlayerId: String?, accountPlayerId: String?) -> String? {
        guard let bookingPlayerId, let accountPlayerId, bookingPlayerId != accountPlayerId else { return nil }
        return coachFirst(playerName)
    }

    public static func movedBanner(fromDay: String, coach: String) -> String {
        "Moved here from \(fromDay). \(coach) was told."
    }

    public static func showsFamilyBanner(rescheduledBy: String?) -> Bool {
        rescheduledBy == "family"
    }
}
