import Foundation

public enum GroupReportReason: String, CaseIterable, Sendable, Equatable, Hashable, Encodable {
    case spam
    case harassment
    case other

    public var label: String {
        switch self {
        case .spam: GroupReportCopy.spam
        case .harassment: GroupReportCopy.harassment
        case .other: GroupReportCopy.other
        }
    }
}

public enum GroupReportCopy {
    public static let row = "Report"
    public static let title = "Report"
    public static let spam = "Spam"
    public static let harassment = "Harassment"
    public static let other = "Something else"
    public static let confirmTitle = "Send report?"
    public static let confirmMessage = "This sends a report about this group for review. It won’t block anyone."
    public static let confirmButton = "Report"
    public static let back = "Back"
    public static let saved = "Report saved."
    public static let retryable = "Couldn’t send the report. Try again."
    public static let definite = "Couldn’t send the report."
    public static let unknown = "We couldn’t confirm whether the report was sent."
}

public struct GroupReportInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let reason: GroupReportReason
    public init(threadId: String, reason: GroupReportReason) { self.threadId = threadId; self.reason = reason }
}

public struct GroupReportResult: Decodable, Sendable, Equatable {
    public let reported: Bool
    public let alreadyReported: Bool
}

extension Call where Input == GroupReportInput, Output == GroupReportResult { public static var reportThreadGroup: Self { .init(.reportThreadGroup) } }

public enum GroupReportOutcome: Sendable, Equatable {
    case saved
    case retryable
    case definite
    case unauthorized
    case superseded
    case unknown

    public var message: String? {
        switch self {
        case .saved: GroupReportCopy.saved
        case .retryable: GroupReportCopy.retryable
        case .definite: GroupReportCopy.definite
        case .unknown: GroupReportCopy.unknown
        case .unauthorized, .superseded: nil
        }
    }

    public var isFailure: Bool { self != .saved && self != .superseded }
    public var losesEligibility: Bool { self == .definite }
}

public final class GroupReportLive: @unchecked Sendable {
    private let lock = NSLock()
    private var ticket: Int?

    public init() {}

    public func start(_ id: Int) { lock.withLock { ticket = id } }
    public func end() { lock.withLock { ticket = nil } }
    public func isLive(_ id: Int) -> Bool { lock.withLock { ticket == id } }
}

public struct GroupReportSubmission: Sendable, Equatable {
    public let outcome: GroupReportOutcome
    public let error: APIError?
}

public enum GroupReport {
    public static func canReport(_ membership: GroupMembership?) -> Bool { membership?.canReportGroup == true }

    public static func outcome(of result: GroupReportResult) -> GroupReportOutcome { result.reported ? .saved : .unknown }

    public static func outcome(of error: APIError) -> GroupReportOutcome {
        if error.isSuperseded { return .superseded }
        return switch (error.status, error.code) {
        case (429, "rate_limited"): .retryable
        case (401, "unauthorized"): .unauthorized
        case (400, "bad_request"), (422, "invalid_input"), (403, "forbidden"), (404, "not_found"): .definite
        default: .unknown
        }
    }

    public static func stillCurrent(live: GroupReportLive, id: Int, intended: GroupContext, current: @escaping @MainActor () -> GroupContext) -> @Sendable () async -> Bool {
        { await MainActor.run { live.isLive(id) && intended.accepts(current()) } }
    }

    public static func submit(_ api: APIClient, threadId: String, reason: GroupReportReason, stillCurrent: @Sendable @escaping () async -> Bool) async -> GroupReportSubmission {
        do throws(APIError) {
            let result = try await api.run(.reportThreadGroup, GroupReportInput(threadId: threadId, reason: reason), stillCurrent: stillCurrent)
            return GroupReportSubmission(outcome: outcome(of: result), error: nil)
        } catch {
            return GroupReportSubmission(outcome: outcome(of: error), error: error)
        }
    }

    public static func failure(_ outcome: GroupReportOutcome) -> APIError? {
        outcome.message.flatMap { outcome.isFailure ? APIError(code: "group_report", message: $0, status: 0) : nil }
    }
}

public struct GroupReportFlow: Sendable, Equatable {
    public enum Phase: Sendable, Equatable {
        case choosing
        case confirming(GroupReportReason)
        case sending(id: Int, reason: GroupReportReason)
    }

    public private(set) var phase: Phase = .choosing
    private var issued = 0

    public init() {}

    public var confirming: GroupReportReason? { if case .confirming(let reason) = phase { reason } else { nil } }
    public var isSending: Bool { if case .sending = phase { true } else { false } }

    @discardableResult public mutating func choose(_ reason: GroupReportReason) -> Bool {
        switch phase {
        case .choosing, .confirming:
            phase = .confirming(reason)
            return true
        case .sending:
            return false
        }
    }

    public mutating func back() {
        if case .confirming = phase { phase = .choosing }
    }

    public mutating func begin() -> (id: Int, reason: GroupReportReason)? {
        guard case .confirming(let reason) = phase else { return nil }
        issued += 1
        phase = .sending(id: issued, reason: reason)
        return (issued, reason)
    }

    @discardableResult public mutating func finish(id: Int) -> Bool {
        guard case .sending(let current, _) = phase, current == id else { return false }
        phase = .choosing
        return true
    }

    public mutating func dismissed() {
        if case .confirming = phase { phase = .choosing }
    }

    public mutating func reset() { phase = .choosing }
}
