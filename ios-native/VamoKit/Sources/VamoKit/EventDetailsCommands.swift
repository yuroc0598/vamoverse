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

extension Call where Input == RegistrationIdInput, Output == EventCancelInviteResult { public static var cancelEventInvite: Self { .init(.cancelEventInvite) } }
extension Call where Input == RegistrationIdInput, Output == EventCancelInviteResult { public static var cancelRegistrationInvite: Self { .init(.cancelRegistrationInvite) } }

extension Call where Input == EventInviteToOptionInput, Output == EventInviteToOptionResult { public static var inviteToEvent: Self { .init(.inviteToEvent) } }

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
