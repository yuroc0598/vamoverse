import Foundation

public struct MoveTimeOption: Decodable, Sendable, Equatable, Identifiable {
    public let sessionId: String
    public let startsAt: Date
    public let dayText: String
    public let timeText: String
    public let place: String?
    public let priceText: String?
    public let spotsText: String?
    public var id: String { sessionId }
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

public struct MoveTargetsResponse: Decodable, Sendable, Equatable {
    public let allowed: Bool
    public let reason: String?
    public let deadlineText: String?
    public let times: [MoveTimeOption]
    public let askCoach: MoveAskCoach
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

extension Command where Input == BookingInput, Output == MoveTargetsResponse {
    public static var bookingsMoveTargets: Self { .init("bookings.moveTargets") }
}

extension Command where Input == MoveBookingInput, Output == MoveBookingResult {
    public static var bookingsMove: Self { .init("bookings.move") }
}

public struct MoveAnswerInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let answer: String
    public let token: String?
    public init(bookingId: String, token: String? = nil) { self.bookingId = bookingId; self.answer = "ok"; self.token = token }
}

public struct MoveAnswerResult: Decodable, Sendable, Equatable {
    public let message: String?
}

extension Command where Input == MoveAnswerInput, Output == MoveAnswerResult {
    public static var bookingsMoveAnswer: Self { .init("bookings.moveAnswer") }
}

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

    public static func subtitle(coach: String, childFirstName: String?) -> String {
        if let childFirstName {
            return "\(coach)’s availability \(childFirstName) isn’t already in."
        }
        return "\(coach)’s availability I’m not already in."
    }

    public static func emptyText(coach: String) -> String {
        "\(coach) has no other availability for this. Message \(coach) to find one."
    }

    public static func messageLabel(coach: String) -> String {
        "Message \(coach)"
    }

    public static func confirmTitle(dayText: String, timeText: String) -> String {
        "Move to \(dayText), \(timeText)?"
    }

    public static func confirmBody(currentDay: String, isPaid: Bool, coach: String) -> String {
        "My \(currentDay) spot opens up for others.\(isPaid ? " My payment moves over." : "") \(coach) is told."
    }

    public static func movedToast(dayText: String, coach: String) -> String {
        "Moved to \(dayText). \(coach) is told."
    }

    public static func movedBanner(fromDay: String, coach: String) -> String {
        "Moved here from \(fromDay). \(coach) was told."
    }

    public static func showsFamilyBanner(rescheduledBy: String?) -> Bool {
        rescheduledBy == "family"
    }
}
