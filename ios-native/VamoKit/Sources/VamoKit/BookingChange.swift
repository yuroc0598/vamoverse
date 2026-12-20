import Foundation

/// Build 83 slice C: per-booking acceptance of a coach's move/edit (BE2 bank,
/// no revisions table: rev is the booking's moved_at ISO; pending rides
/// moved_at/move_answered_at; declined rides move_declined_at).
/// CTO C (binding): pending persists server-side with no timeout/revert;
/// decline cancels ONLY that learner's occurrence (free, protections; never
/// siblings/series); independent per-student per-occurrence per-revision;
/// latest revision only (stale answers conflict); notify once + counts.
public struct BookingChange: Decodable, Sendable, Equatable {
    public let rev: String?
    public let state: String

    public var isPending: Bool { state == "pending" }
    public var isAccepted: Bool { state == "accepted" }

    public init(rev: String? = nil, state: String = "none") {
        self.rev = rev; self.state = state
    }

    private enum Keys: String, CodingKey { case rev, state }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        rev = (try? c.decodeIfPresent(String.self, forKey: .rev)) ?? nil
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? "none"
    }
}

public struct BookingChangeEnvelope: Decodable, Sendable, Equatable {
    public let change: BookingChange

    public init(change: BookingChange = BookingChange()) { self.change = change }

    private enum Keys: String, CodingKey { case change }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        change = (try? c.decodeIfPresent(BookingChange.self, forKey: .change)) ?? BookingChange()
    }
}

public struct ChangeCounts: Decodable, Sendable, Equatable {
    public let rev: String?
    public let pending: Int
    public let accepted: Int
    public let declined: Int

    public var total: Int { pending + accepted + declined }
    public var hasMove: Bool { rev != nil || total > 0 }

    public init(rev: String? = nil, pending: Int = 0, accepted: Int = 0, declined: Int = 0) {
        self.rev = rev; self.pending = pending; self.accepted = accepted; self.declined = declined
    }

    private enum Keys: String, CodingKey { case rev, pending, accepted, declined }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        rev = (try? c.decodeIfPresent(String.self, forKey: .rev)) ?? nil
        pending = (try? c.decodeIfPresent(Int.self, forKey: .pending)) ?? 0
        accepted = (try? c.decodeIfPresent(Int.self, forKey: .accepted)) ?? 0
        declined = (try? c.decodeIfPresent(Int.self, forKey: .declined)) ?? 0
    }
}

public struct SessionChangeEnvelope: Decodable, Sendable, Equatable {
    public let changeCounts: ChangeCounts

    public init(changeCounts: ChangeCounts = ChangeCounts()) { self.changeCounts = changeCounts }

    private enum Keys: String, CodingKey { case changeCounts }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        changeCounts = (try? c.decodeIfPresent(ChangeCounts.self, forKey: .changeCounts)) ?? ChangeCounts()
    }
}

public struct RosterChangeRow: Decodable, Sendable, Equatable {
    public let bookingId: String?
    public let change: String?

    public init(bookingId: String? = nil, change: String? = nil) {
        self.bookingId = bookingId; self.change = change
    }

    private enum Keys: String, CodingKey { case bookingId, change }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        bookingId = (try? c.decodeIfPresent(String.self, forKey: .bookingId)) ?? nil
        change = (try? c.decodeIfPresent(String.self, forKey: .change)) ?? nil
    }
}

public struct ChangeAnswerInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let token: String?
    public init(bookingId: String, token: String? = nil) { self.bookingId = bookingId; self.token = token }
}

public struct AcceptChangeResult: Decodable, Sendable, Equatable {
    public let bookingId: String
    public let rev: String

    public init(bookingId: String, rev: String) { self.bookingId = bookingId; self.rev = rev }

    private enum Keys: String, CodingKey { case bookingId, rev }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        bookingId = try c.decode(String.self, forKey: .bookingId)
        rev = try c.decode(String.self, forKey: .rev)
    }
}

public struct DeclineChangeResult: Decodable, Sendable, Equatable {
    public let bookingId: String
    public let status: String
    public let message: String?

    public init(bookingId: String, status: String, message: String? = nil) {
        self.bookingId = bookingId; self.status = status; self.message = message
    }

    private enum Keys: String, CodingKey { case bookingId, status, message }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        bookingId = try c.decode(String.self, forKey: .bookingId)
        status = try c.decode(String.self, forKey: .status)
        message = (try? c.decodeIfPresent(String.self, forKey: .message)) ?? nil
    }
}

extension Command where Input == BookingInput, Output == BookingChangeEnvelope { public static var bookingsGetChange: Self { .init("bookings.get") } }
extension Command where Input == ChangeAnswerInput, Output == AcceptChangeResult { public static var bookingsAcceptChange: Self { .init("bookings.acceptChange") } }
extension Command where Input == ChangeAnswerInput, Output == DeclineChangeResult { public static var bookingsDeclineChange: Self { .init("bookings.declineChange") } }
extension Command where Input == SessionIdInput, Output == SessionChangeEnvelope { public static var sessionsGetChange: Self { .init("sessions.get") } }
extension Command where Input == SessionIdInput, Output == [RosterChangeRow] { public static var sessionsRosterChanges: Self { .init("sessions.roster") } }

public enum BookingChangeCopy {
    public static let accept = "Accept change"
    public static let decline = "Decline"
    public static let declineTitle = "Decline this change?"
    public static let back = "Back"
    public static let acceptedToast = "Accepted."
    public static let responses = "Student responses"
    public static let declineMessage = "This cancels only this booking, free — the rest of the series stays as is."

    /// Gap 1+2 dialog body: who + new slot + court, the previous slot, and the
    /// cancel-notify consequence. Mirrors the mock's "Decline change?" dialog.
    public static func declineDetail(child: String?, when: String, court: String?, previously: String?, coach: String, kind: String) -> String {
        var head = [child, when].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        if let court, !court.isEmpty { head += (head.isEmpty ? "" : " · ") + court }
        var lines = [head]
        if let previously, !previously.isEmpty { lines.append("Previously \(previously)") }
        lines.append("If you decline, the \(SessionCancelCopy.playerWhat(kind: kind)) is cancelled and \(coach) is told.")
        return lines.joined(separator: "\n")
    }

    public static func learnerLine(state: String) -> String {
        switch state {
        case "accepted": return "Confirmed · Change accepted"
        case "declined": return "Declined"
        default: return "Pending acceptance"
        }
    }

    public static func replyLabel(state: String?) -> String? {
        switch state {
        case "accepted": return "Accepted"
        case "declined": return "Declined"
        case "pending": return "Pending"
        default: return nil
        }
    }

    public static func coachSummary(counts: ChangeCounts) -> String {
        if counts.total <= 1 {
            if counts.declined > 0 { return "Declined" }
            if counts.accepted > 0 { return "Confirmed · Change accepted" }
            return "Pending acceptance"
        }
        var parts = ["\(counts.accepted) of \(counts.total) accepted"]
        if counts.pending > 0 { parts.append("\(counts.pending) pending") }
        if counts.declined > 0 { parts.append("\(counts.declined) declined") }
        return parts.joined(separator: " · ")
    }
}

public enum BookingChangeLogic {
    public static func replyMap(_ rows: [RosterChangeRow]) -> [String: String] {
        var out: [String: String] = [:]
        for row in rows {
            guard let id = row.bookingId, !id.isEmpty, let change = row.change, !change.isEmpty else { continue }
            out[id] = change
        }
        return out
    }
}
