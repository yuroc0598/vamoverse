import Foundation

// 6.6 event-details actions (BE1 contract; outputs decode tolerantly).
// Single-id actions reuse the existing RegistrationIdInput (Events.swift).
public struct EventInviteToOptionInput: Encodable, Sendable {
    public let eventId: String
    public let optionId: String
    public let playerId: String
    public init(eventId: String, optionId: String, playerId: String) {
        self.eventId = eventId; self.optionId = optionId; self.playerId = playerId
    }
}

public struct EventInviteToOptionResult: Decodable, Sendable, Equatable {
    public let registrationId: String?
    public let expiresAt: Date?
}

public struct EventRemindResult: Decodable, Sendable, Equatable {
    public let remindedAt: Date?
    public let nextAllowedAt: Date?
    public let message: String?
}

public struct EventCancelInviteResult: Decodable, Sendable, Equatable {
    public let message: String?
}

extension Call where Input == RegistrationIdInput, Output == EventRemindResult { public static var remindEventInvite: Self { .init(.remindEventInvite) } }
extension Call where Input == RegistrationIdInput, Output == EventRemindResult { public static var remindRegistration: Self { .init(.remindRegistration) } }

extension Call where Input == RegistrationIdInput, Output == EventCancelInviteResult { public static var cancelRegistrationInvite: Self { .init(.cancelRegistrationInvite) } }

extension Call where Input == EventInviteToOptionInput, Output == EventInviteToOptionResult { public static var inviteToEvent: Self { .init(.inviteToEvent) } }

public struct SendInvitesInput: Encodable, Sendable {
    public let playerIds: [String]
    public let eventId: String
    public init(playerIds: [String], eventId: String) {
        self.playerIds = playerIds; self.eventId = eventId
    }
}

public struct SendInvitesSkipped: Decodable, Sendable, Equatable {
    public let name: String?
    public let reason: String?
}

public struct SendInvitesResult: Decodable, Sendable, Equatable {
    public let sent: Int?
    public let skipped: [SendInvitesSkipped]?
    public let message: String?
}

extension Call where Input == SendInvitesInput, Output == SendInvitesResult { public static var sendInvites: Self { .init(.sendInvites) } }

public struct EventInviteByPhoneInput: Encodable, Sendable {
    public let eventId: String
    public let optionId: String
    public let phone: String
    public let name: String?
    public init(eventId: String, optionId: String, phone: String, name: String? = nil) {
        self.eventId = eventId; self.optionId = optionId; self.phone = phone; self.name = name
    }
}

public struct EventInviteByPhoneResult: Decodable, Sendable, Equatable {
    public let ok: Bool?
    public let registrationId: String?
    public let inviteId: String?
}

extension Call where Input == EventInviteByPhoneInput, Output == EventInviteByPhoneResult { public static var invitePhoneToEvent: Self { .init(.invitePhoneToEvent) } }

// Compose 4: registration removal (refund required: 'full'|'policy'|'none';
// registration view inside result is opaque to the client) + roster summary.
public struct EventRemoveRegistrationInput: Encodable, Sendable {
    public let registrationId: String
    public let refund: String
    public init(registrationId: String, refund: String) {
        self.registrationId = registrationId; self.refund = refund
    }
}

public struct EventRemoveRegistrationResult: Decodable, Sendable, Equatable {
    public let message: String?
    public let refundedCents: Int?
}

extension Call where Input == EventRemoveRegistrationInput, Output == EventRemoveRegistrationResult { public static var removeRegistration: Self { .init(.removeRegistration) } }

public struct TakeoffDaysPreviewInput: Encodable, Sendable, Equatable {
    public let registrationId: String
    public let dayIds: [String]
    public init(registrationId: String, dayIds: [String]) { self.registrationId = registrationId; self.dayIds = dayIds }
}

public struct TakeoffDayPreview: Decodable, Sendable, Equatable, Identifiable {
    public let dayId: String
    public let dayLabel: String
    public let shareCents: Int
    public let refundedCents: Int
    public let back: MoveMoneyBack?
    public var id: String { dayId }

    public var moneyText: String {
        guard let back, !back.lines.isEmpty else { return "\(VamoFormat.money(refundedCents)) back" }
        return back.lines.map(Self.clause).joined(separator: " ")
    }

    private static func clause(_ line: MoveMoneyBackLine) -> String {
        let total = VamoFormat.money(line.priceCents + line.cardFeeCents)
        switch line.way {
        case "card":
            guard line.cardFeeCents > 0 else { return "\(total) goes back to the card." }
            return "\(total) goes back to the card (\(VamoFormat.money(line.priceCents)) + \(VamoFormat.money(line.cardFeeCents)) card fee)."
        case "coach_sends":
            let how = line.method == "cash" ? " in cash" : line.method.map { " by \(VamoFormat.upperFirst($0))" } ?? ""
            return "You send \(total) back\(how)."
        case "if_arrived": return "Reported \(VamoFormat.money(line.priceCents)). If it arrived, you send \(total) back."
        case "off_bill": return "\(total) comes off the open bill."
        case "not_charged": return "The card isn't charged."
        default: return "Hadn't paid. Nothing goes back."
        }
    }
}

public struct TakeoffDaysPreview: Decodable, Sendable, Equatable {
    public let days: [TakeoffDayPreview]
    public let version: String
}

public struct TakeoffDaysInput: Encodable, Sendable, Equatable {
    public let registrationId: String
    public let dayIds: [String]
    public let version: String?
    public let reasonKey: String?
    public let note: String?
    public init(registrationId: String, dayIds: [String], version: String? = nil, reasonKey: String? = nil, note: String? = nil) { self.registrationId = registrationId; self.dayIds = dayIds; self.version = version; self.reasonKey = reasonKey; self.note = note }
}

public struct TakeoffDaysResult: Decodable, Sendable, Equatable {
    public let wholeRemoved: Bool
    public let message: String
}

extension Call where Input == TakeoffDaysPreviewInput, Output == TakeoffDaysPreview { public static var previewTakeoffDays: Self { .init(.previewTakeoffDays) } }
extension Call where Input == TakeoffDaysInput, Output == TakeoffDaysResult { public static var takeoffRegistrationDays: Self { .init(.takeoffRegistrationDays) } }

public struct EventRosterSummaryInput: Encodable, Sendable {
    public let eventId: String
    public let optionId: String?
    public init(eventId: String, optionId: String? = nil) {
        self.eventId = eventId; self.optionId = optionId
    }
}

public struct EventRosterSummary: Decodable, Sendable, Equatable {
    public let taken: Int
    public let invited: Int
    public let waitlist: Int
    public let capacity: Int?
}

extension Call where Input == EventRosterSummaryInput, Output == EventRosterSummary { public static var getRosterSummary: Self { .init(.getRosterSummary) } }

// B-lite session invites (6.6): clinic/lesson name + phone invites on sessions.
// Camps stay on events.inviteToOption/inviteByPhone.
public struct SessionInviteInput: Encodable, Sendable {
    public let sessionId: String
    public let playerId: String
    public init(sessionId: String, playerId: String) { self.sessionId = sessionId; self.playerId = playerId }
}

public struct SessionInviteResult: Decodable, Sendable, Equatable {
    public let bookingId: String?
    public let registrationId: String?
    public let message: String?
}

public struct SessionInvitePhoneInput: Encodable, Sendable {
    public let sessionId: String
    public let phone: String
    public let name: String?
    public init(sessionId: String, phone: String, name: String? = nil) { self.sessionId = sessionId; self.phone = phone; self.name = name }
}

public struct SessionInvitePhoneResult: Decodable, Sendable, Equatable {
    public let bookingId: String?
    public let registrationId: String?
    public let message: String?
}

extension Call where Input == SessionInviteInput, Output == SessionInviteResult { public static var inviteToSession: Self { .init(.inviteToSession) } }

extension Call where Input == SessionInvitePhoneInput, Output == SessionInvitePhoneResult { public static var invitePhoneToSession: Self { .init(.invitePhoneToSession) } }
