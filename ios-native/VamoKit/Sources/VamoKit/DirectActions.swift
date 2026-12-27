import Foundation

public enum DirectAction: String, Sendable, Equatable, Hashable {
    case block
    case unblock
    case report

    public var needsConfirmation: Bool { true }
}

public enum DirectRole: Sendable, Equatable {
    case coachToFamily
    case person
}

public enum DirectActionCopy {
    public static let cancel = "Cancel"

    public static func label(_ action: DirectAction) -> String {
        switch action {
        case .block: "Block"
        case .unblock: "Unblock"
        case .report: "Report"
        }
    }

    public static func title(_ action: DirectAction, name: String) -> String? {
        switch action {
        case .block: "Block \(name)?"
        case .report: "Send report?"
        case .unblock: "Unblock \(name)?"
        }
    }

    public static func message(_ action: DirectAction, name: String, role: DirectRole) -> String? {
        switch (action, role) {
        case (.block, _): "You can\u{2019}t message, remind, book or invite each other.\n\nBooked lessons stay, and what\u{2019}s owed can still be paid. Open requests, invites and waitlist places end."
        case (.report, _): "You and \(firstName(name)) won\u{2019}t be able to message, book or invite each other. We\u{2019}ll review your report."
        case (.unblock, _): "You\u{2019}ll be able to message, book and invite each other again. Requests and invites that ended stay closed."
        }
    }

    public static func firstName(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    public static func done(_ action: DirectAction) -> String {
        switch action {
        case .block: "Blocked."
        case .unblock: "Unblocked."
        case .report: "Report sent."
        }
    }
}

public struct ThreadActionInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let reason: String?
    public let evidenceMessageIds: [String]?
    public init(threadId: String, reason: String? = nil, evidenceMessageIds: [String]? = nil) { self.threadId = threadId; self.reason = reason; self.evidenceMessageIds = evidenceMessageIds }
}

public enum DirectReportReason: String, Sendable, CaseIterable {
    case spam = "Spam"
    case harassment = "Harassment"
    case other = "Something else"

    public var wireValue: String {
        switch self {
        case .spam: return "spam"
        case .harassment: return "harassment"
        case .other: return "other"
        }
    }
}

public struct ThreadBlockResult: Decodable, Sendable, Equatable { public let blocked: Bool }
extension Call where Input == ThreadActionInput, Output == Ignored { public static var blockThread: Self { .init(.blockThread) } }
extension Call where Input == ThreadIdInput, Output == Ignored { public static var unblockThread: Self { .init(.unblockThread) } }
extension Call where Input == ThreadActionInput, Output == Ignored { public static var reportThread: Self { .init(.reportThread) } }

public struct UpdateAnswerInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public init(bookingId: String) { self.bookingId = bookingId }
}

public struct MoveAnswerInput: Encodable, Sendable, Equatable {
    public let bookingId: String
    public let answer: String
    public let token: String?
    public init(bookingId: String, answer: String = "ok", token: String? = nil) { self.bookingId = bookingId; self.answer = answer; self.token = token }
}

public struct UpdateAnswerResult: Decodable, Sendable, Equatable {
    public let message: String?
    public init(from decoder: any Decoder) throws {
        message = try? decoder.container(keyedBy: Keys.self).decodeIfPresent(String.self, forKey: .message)
    }
    private enum Keys: String, CodingKey { case message }
}

extension Call where Input == UpdateAnswerInput, Output == MarkPaidResult { public static var markBookingPaid: Self { .init(.markBookingPaid) } }

extension Call where Input == UpdateAnswerInput, Output == UpdateAnswerResult {
    public static var cancelBooking: Self { .init(.cancelBooking) }
}
extension Call where Input == MoveAnswerInput, Output == UpdateAnswerResult { public static var answerBookingMove: Self { .init(.answerBookingMove) } }

public struct DirectActionMachine: Sendable, Equatable {
    public enum Phase: Sendable, Equatable {
        case idle
        case confirming(DirectAction)
        case pending(id: Int, action: DirectAction)
        case inFlight(id: Int, action: DirectAction)
        case reconciling(id: Int)
    }

    public enum Effect: Sendable, Equatable {
        case none
        case confirm(DirectAction)
        case run(id: Int)
    }

    public struct Dispatch: Sendable, Equatable {
        public let id: Int
        public let action: DirectAction
        public let context: GroupContext
    }

    public private(set) var phase: Phase = .idle
    public private(set) var initiating: GroupContext?
    private var counter = 0

    public init() {}

    public var busy: Bool { phase != .idle }

    public var confirming: DirectAction? {
        if case .confirming(let action) = phase { return action }
        return nil
    }

    public var activeID: Int? {
        switch phase {
        case .idle, .confirming: nil
        case .pending(let id, _), .inFlight(let id, _), .reconciling(let id): id
        }
    }

    public mutating func tap(_ action: DirectAction, available: [DirectAction], context: GroupContext, muteBusy: Bool = false) -> Effect {
        guard phase == .idle, !muteBusy, context.userId != nil, available.contains(action) else { return .none }
        initiating = context
        if action.needsConfirmation {
            phase = .confirming(action)
            return .confirm(action)
        }
        counter += 1
        phase = .pending(id: counter, action: action)
        return .run(id: counter)
    }

    public mutating func confirm(_ accepted: Bool, available: [DirectAction], current: GroupContext) -> Effect {
        guard case .confirming(let action) = phase, let initiating else { return .none }
        guard accepted, initiating.accepts(current), available.contains(action) else {
            reset()
            return .none
        }
        counter += 1
        phase = .pending(id: counter, action: action)
        return .run(id: counter)
    }

    public mutating func begin(id: Int, available: [DirectAction], current: GroupContext, cancelled: Bool) -> Dispatch? {
        guard case .pending(let pending, let action) = phase, pending == id, let initiating else { return nil }
        guard initiating.accepts(current, cancelled: cancelled), available.contains(action) else {
            reset()
            return nil
        }
        phase = .inFlight(id: id, action: action)
        return Dispatch(id: id, action: action, context: initiating)
    }

    public mutating func succeeded(id: Int) -> Bool {
        guard case .inFlight(let running, _) = phase, running == id else { return false }
        phase = .reconciling(id: id)
        return true
    }

    @discardableResult
    public mutating func failed(id: Int) -> Bool {
        guard case .inFlight(let running, _) = phase, running == id else { return false }
        phase = .reconciling(id: id)
        return true
    }

    public mutating func cancelled(id: Int) {
        guard activeID == id else { return }
        reset()
    }

    public mutating func refreshed(id: Int) {
        guard case .reconciling(let running) = phase, running == id else { return }
        reset()
    }

    public mutating func reset() {
        phase = .idle
        initiating = nil
    }
}
