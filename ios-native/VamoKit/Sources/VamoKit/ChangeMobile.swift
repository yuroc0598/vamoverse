import Foundation

// Change mobile (signed-in): typed wire, outcome classification and a pure flow state machine.
// No user-facing copy lives here: strings belong to the approved screens. Everything is driven by the
// server-supplied `resendAt` / `expiresAt` / `retryAt` / `attemptsLeft`; the client never hard-codes a timer.
// The commands are the final names from BE1's contract (full contract section 15), distinct from the
// signed-out sign-in intents, which this flow never uses.

public struct ChangeMobileStartInput: Encodable, Sendable, Equatable {
    public let phone: String
    public let currentPassword: String?

    public init(phone: String, currentPassword: String? = nil) {
        self.phone = phone
        self.currentPassword = currentPassword
    }
}

public struct ChangeMobileResendInput: Encodable, Sendable, Equatable {
    public let phone: String

    public init(phone: String) { self.phone = phone }
}

public struct ChangeMobileVerifyInput: Encodable, Sendable, Equatable {
    public let phone: String
    public let code: String

    public init(phone: String, code: String) {
        self.phone = phone
        self.code = code
    }
}

public struct ChangeMobileVerified: Decodable, Sendable, Equatable {
    public let actor: Account
    public let phone: String
    public let phoneText: String?

    public init(actor: Account, phone: String, phoneText: String?) {
        self.actor = actor
        self.phone = phone
        self.phoneText = phoneText
    }
}

extension Call where Input == ChangeMobileStartInput, Output == PhoneCodeSent { public static var startPhoneChange: Self { .init(.startPhoneChange) } }
// Provisional: Dev has not cleared the in-place Resend command yet; nothing calls it unless the flow is built with `allowResend`.
extension Call where Input == ChangeMobileResendInput, Output == PhoneCodeSent { public static var resendPhoneChangeCode: Self { .init(.resendPhoneChangeCode) } }
extension Call where Input == ChangeMobileVerifyInput, Output == ChangeMobileVerified { public static var finishPhoneChange: Self { .init(.finishPhoneChange) } }

public enum ChangeMobileCommand: Sendable, Equatable { case start, resend, verify }

public enum ChangeMobileFailure: Sendable, Equatable {
    case invalidPhone
    case phoneNotSupported
    case currentPasswordRequired
    case wrongPassword(attemptsLeft: Int?)
    case reauthRequired
    case rateLimited(retryAt: Date?)
    case resendTooSoon(resendAt: Date?)
    case locked(retryAt: Date?)
    case unavailable(retryAt: Date?)
    case codeWrong(attemptsLeft: Int?)
    case tooManyAttempts
    case codeExpired
    case noCode
    case phoneChanged
    case unauthorized
    case notChanged
    case unknown
    case superseded

    /// The server answered with a definite refusal: nothing happened that the user must reconcile.
    public var isDefinite: Bool {
        switch self {
        case .unauthorized, .notChanged, .unknown, .superseded: false
        default: true
        }
    }

    /// The pending code is gone or unusable: the user has to ask for a new one from the number entry.
    public var needsNewCode: Bool { self == .tooManyAttempts || self == .codeExpired || self == .noCode }
}

public struct ChangeMobileAnswer<Value: Sendable & Equatable>: Sendable, Equatable {
    public let value: Value?
    public let failure: ChangeMobileFailure?
    public let error: APIError?

    public static func success(_ value: Value) -> Self { .init(value: value, failure: nil, error: nil) }
    public static func failed(_ failure: ChangeMobileFailure, _ error: APIError? = nil) -> Self { .init(value: nil, failure: failure, error: error) }
}

public final class ChangeMobileLive: @unchecked Sendable {
    private let lock = NSLock()
    private var ticket: Int?

    public init() {}

    public func start(_ id: Int) { lock.withLock { ticket = id } }
    public func end() { lock.withLock { ticket = nil } }
    public func isLive(_ id: Int) -> Bool { lock.withLock { ticket == id } }
}

public enum ChangeMobile {
    private struct Row { let status: Int; let code: String; let commands: Set<ChangeMobileCommand> }

    private static let rows: [String: Row] = [
        "invalid_phone": Row(status: 400, code: "bad_request", commands: [.start, .resend, .verify]),
        "phone_not_supported": Row(status: 400, code: "bad_request", commands: [.start, .resend, .verify]),
        "current_password_required": Row(status: 400, code: "bad_request", commands: [.start]),
        "wrong_password": Row(status: 400, code: "bad_request", commands: [.start]),
        "reauth_required": Row(status: 403, code: "forbidden", commands: [.start, .resend, .verify]),
        "rate_limited": Row(status: 429, code: "rate_limited", commands: [.start, .resend]),
        "resend_too_soon": Row(status: 429, code: "rate_limited", commands: [.start, .resend]),
        "code_locked": Row(status: 429, code: "rate_limited", commands: [.start, .resend, .verify]),
        "auth_unavailable": Row(status: 503, code: "unavailable", commands: [.start, .resend]),
        "code_wrong": Row(status: 400, code: "bad_request", commands: [.verify]),
        "too_many_attempts": Row(status: 400, code: "bad_request", commands: [.verify]),
        "code_expired": Row(status: 400, code: "bad_request", commands: [.verify, .resend]),
        "no_code": Row(status: 400, code: "bad_request", commands: [.verify, .resend]),
        "phone_changed": Row(status: 409, code: "conflict", commands: [.verify]),
    ]

    static func count(_ error: APIError, _ key: String) -> Int? {
        if case .number(let value)? = error.details?[key], value >= 0, value == value.rounded(), value < 1_000 { return Int(value) }
        return nil
    }

    static func date(_ error: APIError, _ key: String) -> Date? { error.detail(key).flatMap(VamoJSON.parseDate) }

    /// Maps one failed answer to a typed failure. A reason is honoured only for the command and HTTP status the contract
    /// names it for; everything else (including every unrecognised 4xx, every 5xx other than the uniform 503, status 0 and a
    /// decode failure) is `.unknown`, which never claims that nothing happened.
    public static func failure(of error: APIError, for command: ChangeMobileCommand) -> ChangeMobileFailure {
        if error.isSuperseded { return .superseded }
        if error.status == 401 { return .unauthorized }
        guard let reason = error.reason, let row = rows[reason], row.commands.contains(command) else { return .unknown }
        let status = error.isInvalidInput ? 400 : error.status
        let code = error.isInvalidInput ? "bad_request" : error.code
        guard row.status == status, row.code == code else { return .unknown }
        switch reason {
        case "invalid_phone": return .invalidPhone
        case "phone_not_supported": return .phoneNotSupported
        case "current_password_required": return .currentPasswordRequired
        case "wrong_password": return .wrongPassword(attemptsLeft: count(error, "attemptsLeft"))
        case "reauth_required": return .reauthRequired
        case "rate_limited": return .rateLimited(retryAt: date(error, "retryAt"))
        case "resend_too_soon": return .resendTooSoon(resendAt: date(error, "resendAt"))
        case "code_locked": return .locked(retryAt: date(error, "retryAt"))
        case "auth_unavailable": return .unavailable(retryAt: date(error, "retryAt"))
        case "code_wrong": return .codeWrong(attemptsLeft: count(error, "attemptsLeft"))
        case "too_many_attempts": return .tooManyAttempts
        case "code_expired": return .codeExpired
        case "no_code": return .noCode
        case "phone_changed": return .phoneChanged
        default: return .unknown
        }
    }

    private static func usable(_ sent: PhoneCodeSent) -> Bool { !sent.phone.isEmpty }

    public static func start(_ api: APIClient, phone: String, currentPassword: String?, stillCurrent: @Sendable @escaping () async -> Bool) async -> ChangeMobileAnswer<PhoneCodeSent> {
        do throws(APIError) {
            let sent = try await api.run(.startPhoneChange, ChangeMobileStartInput(phone: phone, currentPassword: currentPassword), stillCurrent: stillCurrent)
            return usable(sent) ? .success(sent) : .failed(.unknown)
        } catch {
            return .failed(failure(of: error, for: .start), error)
        }
    }

    public static func resend(_ api: APIClient, phone: String, stillCurrent: @Sendable @escaping () async -> Bool) async -> ChangeMobileAnswer<PhoneCodeSent> {
        do throws(APIError) {
            let sent = try await api.run(.resendPhoneChangeCode, ChangeMobileResendInput(phone: phone), stillCurrent: stillCurrent)
            return usable(sent) ? .success(sent) : .failed(.unknown)
        } catch {
            return .failed(failure(of: error, for: .resend), error)
        }
    }

    /// Success is claimed only when the answer decodes strictly, names the number that was verified, and (when known) belongs to the
    /// same account the attempt started under.
    public static func verify(_ api: APIClient, phone: String, code: String, expectingUser: String? = nil, originalPhone: String? = nil, stillCurrent: @Sendable @escaping () async -> Bool) async -> ChangeMobileAnswer<ChangeMobileVerified> {
        do throws(APIError) {
            let verified = try await api.run(.finishPhoneChange, ChangeMobileVerifyInput(phone: phone, code: code), stillCurrent: stillCurrent)
            let sameAccount = expectingUser.map { $0 == verified.actor.userId } ?? true
            // A real change: the target differs from the number the attempt started from (a neutral same-number 200 proves nothing).
            let changed = originalPhone.map { ChangeMobileFlow.normalizedNumber($0) != ChangeMobileFlow.normalizedNumber(phone) } ?? true
            return verified.phone == phone && verified.actor.phone == phone && sameAccount && changed ? .success(verified) : .failed(.unknown)
        } catch {
            return .failed(failure(of: error, for: .verify), error)
        }
    }
}

public struct ChangeMobileFlow: Equatable, Sendable {
    public enum Step: Equatable, Sendable {
        case number
        case code(PhoneCodeSent)
        case done(ChangeMobileVerified)
    }

    public enum Work: Equatable, Sendable { case start, resend, verify, check }
    public enum Action: Equatable, Sendable { case start, resend, verify }

    public struct Ticket: Equatable, Sendable {
        public let id: Int
        public let work: Work
    }

    /// A server-supplied wait and what it blocks (Dev's pinned scopes): `resend_too_soon.resendAt` blocks Start and Resend only for the
    /// same normalized number; `rate_limited` / `auth_unavailable` `retryAt` block Start and Resend for every number but never a valid
    /// Verify; `code_locked.retryAt` blocks the whole change flow (Start, Resend and Verify).
    public struct Hold: Equatable, Sendable {
        public enum Scope: Equatable, Sendable { case sameNumber(String), sends, flow }
        public let until: Date
        public let scope: Scope
    }

    public static let codeLength = 6

    public private(set) var step: Step = .number
    public private(set) var draft = ""
    public private(set) var failure: ChangeMobileFailure?
    public private(set) var holds: [Hold] = []
    public private(set) var working: Ticket?
    public private(set) var unconfirmed = false
    public private(set) var startedFrom: String?
    public private(set) var startedUser: String?
    private var submitted = ""
    public private(set) var retryLeft = 0
    public let allowResend: Bool
    public let allowRetryAfterReadback: Bool
    private var issued = 0

    /// Both switches stay off until BE1/Dev clear them: in-place Resend, and one retry of the same code after a read-back that
    /// shows the number did not change.
    public init(allowResend: Bool = false, allowRetryAfterReadback: Bool = false) {
        self.allowResend = allowResend
        self.allowRetryAfterReadback = allowRetryAfterReadback
    }

    public static func normalizeCode(_ text: String) -> String { String(text.filter { ("0"..."9").contains($0) }.prefix(codeLength)) }

    /// US/Canada numbers compare by their ten national digits, whatever the typed or server format.
    public static func normalizedNumber(_ text: String) -> String {
        var digits = text.filter { ("0"..."9").contains($0) }
        if digits.count == 11, digits.hasPrefix("1") { digits.removeFirst() }
        return digits
    }

    public var isBusy: Bool { working != nil }
    public var sent: PhoneCodeSent? { if case .code(let sent) = step { sent } else { nil } }
    public var isDone: Bool { if case .done = step { true } else { false } }
    public var holdUntil: Date? { holds.map(\.until).max() }

    /// Seconds left of the server wait that applies to this action (0 when none applies or it has passed).
    public func holdWait(for action: Action, now: Date) -> Int {
        let until = holds.filter { applies($0, to: action) }.map(\.until).max() ?? .distantPast
        return max(0, Int(until.timeIntervalSince(now).rounded(.up)))
    }

    /// Seconds left of the current wait whatever it blocks (the line beside the failure that set it).
    public func holdRemaining(now: Date) -> Int { max(0, Int((holdUntil ?? .distantPast).timeIntervalSince(now).rounded(.up))) }

    private func applies(_ hold: Hold, to action: Action) -> Bool {
        switch hold.scope {
        case .flow: true
        case .sends: action != .verify
        case .sameNumber(let number):
            switch action {
            case .verify: false
            case .resend: sent.map { Self.normalizedNumber($0.phone) } == number
            case .start: Self.normalizedNumber(draft) == number
            }
        }
    }

    public func resendWait(now: Date) -> Int {
        guard let sent else { return 0 }
        let gate = max(0, Int(sent.resendAt.timeIntervalSince(now).rounded(.up)))
        return max(gate, holdWait(for: .resend, now: now))
    }

    public func canStart(hasPassword: Bool, passwordFilled: Bool, now: Date) -> Bool {
        guard case .number = step, working == nil, !draft.isEmpty, holdWait(for: .start, now: now) == 0 else { return false }
        return !hasPassword || passwordFilled
    }

    /// True once the pending challenge is past the server's `expiresAt`. An expired challenge can no longer be verified or resent,
    /// even when a wait outlasts it; only a fresh Start (with reauthentication where needed) is allowed, and every applicable wait
    /// keeps gating it.
    public func isExpired(now: Date) -> Bool { sent.map { now >= $0.expiresAt } ?? false }

    public func canResend(now: Date) -> Bool { allowResend && sent != nil && working == nil && !unconfirmed && !isExpired(now: now) && resendWait(now: now) == 0 }

    public func canVerify(code: String, now: Date) -> Bool {
        guard sent != nil, working == nil, !isExpired(now: now), holdWait(for: .verify, now: now) == 0, Self.normalizeCode(code).count == Self.codeLength else { return false }
        return !unconfirmed || retryLeft > 0
    }

    public mutating func setDraft(_ text: String) {
        guard case .number = step else { return }
        draft = text
        failure = nil
    }

    public mutating func beginStart(current: String?, user: String? = nil, hasPassword: Bool, passwordFilled: Bool, now: Date) -> Ticket? {
        guard canStart(hasPassword: hasPassword, passwordFilled: passwordFilled, now: now) else { return nil }
        startedFrom = current
        startedUser = user
        submitted = draft
        failure = nil
        return issue(.start)
    }

    public mutating func beginResend(now: Date) -> Ticket? {
        guard canResend(now: now) else { return nil }
        failure = nil
        return issue(.resend)
    }

    public mutating func beginVerify(code: String, now: Date) -> Ticket? {
        guard canVerify(code: code, now: now) else { return nil }
        if unconfirmed { retryLeft -= 1 }
        failure = nil
        return issue(.verify)
    }

    public mutating func beginCheck() -> Ticket? {
        guard unconfirmed, working == nil, sent != nil else { return nil }
        return issue(.check)
    }

    private mutating func issue(_ work: Work) -> Ticket {
        issued += 1
        let ticket = Ticket(id: issued, work: work)
        working = ticket
        return ticket
    }

    private mutating func settle(_ ticket: Ticket, as work: Work) -> Bool {
        guard let working, working == ticket, working.work == work else { return false }
        self.working = nil
        return true
    }

    /// Leaving the code step keeps the resend cooldown of that number: backing out and sending to it again stays gated by the server's
    /// `resendAt` (a different number is not).
    private mutating func retainCooldown() {
        if case .code(let sent) = step { addHold(Hold(until: sent.resendAt, scope: .sameNumber(Self.normalizedNumber(sent.phone)))) }
    }

    /// A successful send replaces only the cooldown of the number it went to (its new `resendAt` now carries it); every other number's
    /// and every account-wide wait stays in force until its own server time.
    private mutating func consumeCooldown(of sent: PhoneCodeSent) {
        let scope = Hold.Scope.sameNumber(Self.normalizedNumber(sent.phone))
        holds.removeAll { $0.scope == scope }
    }

    private func isAboutSubmittedNumber(_ failure: ChangeMobileFailure) -> Bool {
        switch failure {
        case .invalidPhone, .phoneNotSupported, .resendTooSoon: true
        default: false
        }
    }

    private mutating func addHold(_ hold: Hold) {
        holds.removeAll { $0.scope == hold.scope }
        holds.append(hold)
    }

    private mutating func toNumber(_ failure: ChangeMobileFailure) {
        retainCooldown()
        step = .number
        self.failure = failure
        unconfirmed = false
        retryLeft = 0
    }

    private mutating func holdFor(_ failure: ChangeMobileFailure, number: String?) {
        switch failure {
        case .rateLimited(let at), .unavailable(let at): if let at { addHold(Hold(until: at, scope: .sends)) }
        case .locked(let at): if let at { addHold(Hold(until: at, scope: .flow)) }
        case .resendTooSoon(let at): if let at, let number { addHold(Hold(until: at, scope: .sameNumber(Self.normalizedNumber(number)))) }
        default: break
        }
    }

    @discardableResult public mutating func finishStart(_ ticket: Ticket, _ answer: ChangeMobileAnswer<PhoneCodeSent>) -> Bool {
        guard answer.failure != .superseded, settle(ticket, as: .start) else { return false }
        if let sent = answer.value {
            step = .code(sent)
            failure = nil
            consumeCooldown(of: sent)
            unconfirmed = false
            retryLeft = 0
        } else {
            let failed = answer.failure ?? .unknown
            holdFor(failed, number: submitted)
            // A refusal that is about the submitted number is shown only while that number is still the draft: a late answer for A
            // never puts A's message or timer beside an eligible B (its hold is still recorded for A).
            if !isAboutSubmittedNumber(failed) || Self.normalizedNumber(draft) == Self.normalizedNumber(submitted) { failure = failed }
        }
        return true
    }

    @discardableResult public mutating func finishResend(_ ticket: Ticket, _ answer: ChangeMobileAnswer<PhoneCodeSent>) -> Bool {
        guard answer.failure != .superseded, settle(ticket, as: .resend) else { return false }
        if let sent = answer.value {
            step = .code(sent)
            failure = nil
            consumeCooldown(of: sent)
            return true
        }
        let failed = answer.failure ?? .unknown
        switch failed {
        case .codeExpired, .noCode, .reauthRequired, .invalidPhone, .phoneNotSupported, .unknown: toNumber(failed)
        case .resendTooSoon(let at):
            if let at, case .code(let sent) = step { step = .code(PhoneCodeSent(phone: sent.phone, phoneText: sent.phoneText, expiresAt: sent.expiresAt, resendAt: at, attemptsLeft: sent.attemptsLeft)) }
            holdFor(failed, number: sent?.phone)
            failure = failed
        default:
            holdFor(failed, number: sent?.phone)
            failure = failed
        }
        return true
    }

    @discardableResult public mutating func finishVerify(_ ticket: Ticket, _ answer: ChangeMobileAnswer<ChangeMobileVerified>) -> Bool {
        guard answer.failure != .superseded, settle(ticket, as: .verify) else { return false }
        if let verified = answer.value {
            step = .done(verified)
            failure = nil
            unconfirmed = false
            retryLeft = 0
            return true
        }
        let failed = answer.failure ?? .unknown
        switch failed {
        case .codeWrong(let left):
            if let left, case .code(let sent) = step { step = .code(PhoneCodeSent(phone: sent.phone, phoneText: sent.phoneText, expiresAt: sent.expiresAt, resendAt: sent.resendAt, attemptsLeft: left)) }
            failure = failed
            unconfirmed = false
        case .tooManyAttempts, .codeExpired, .noCode, .reauthRequired, .phoneChanged, .invalidPhone, .phoneNotSupported:
            toNumber(failed)
        case .locked:
            holdFor(failed, number: nil)
            failure = failed
            unconfirmed = false
        case .unknown:
            failure = .unknown
            unconfirmed = true
            retryLeft = 0
        default:
            failure = failed
        }
        return true
    }

    /// Applies the authoritative re-read of the signed-in account after an unknown Verify. `refreshed == nil` means the read itself
    /// failed. Success is claimed only when the SAME account's authoritative number equals the number that was being verified AND
    /// differs from the number captured when the attempt started (a neutral same-number attempt can never look like a change).
    @discardableResult public mutating func finishCheck(_ ticket: Ticket, refreshed: Account?) -> Bool {
        guard settle(ticket, as: .check), let sent else { return false }
        guard let refreshed, let phone = refreshed.phone else {
            failure = .unknown
            return true
        }
        // Another account (a different viewer) answering the read proves nothing about this change.
        if let startedUser, refreshed.userId != startedUser {
            failure = .unknown
            return true
        }
        let original = startedFrom.map(Self.normalizedNumber)
        let now = Self.normalizedNumber(phone)
        let pending = Self.normalizedNumber(sent.phone)
        if now == pending, pending != original {
            step = .done(ChangeMobileVerified(actor: refreshed, phone: phone, phoneText: refreshed.phoneText))
            failure = nil
            unconfirmed = false
            retryLeft = 0
        } else if now == original {
            if allowRetryAfterReadback, pending != original {
                failure = .notChanged
                retryLeft = 1
            } else {
                toNumber(.notChanged)
            }
        } else {
            toNumber(.phoneChanged)
        }
        return true
    }

    /// Leaves an expired code step for the number entry (existing Start path), without sending anything and without touching a
    /// still-applicable server wait. A Verify whose answer is unknown is never expired: only the read-back can settle it.
    @discardableResult public mutating func expireIfDue(now: Date) -> Bool {
        guard case .code = step, working == nil, !unconfirmed, isExpired(now: now) else { return false }
        toNumber(.codeExpired)
        return true
    }

    /// Edit number: back to the number entry with only the typed number kept; the pending challenge is dropped and any late
    /// answer for it is ignored. An applicable server wait is kept.
    public mutating func edit() {
        guard !isDone else { return }
        retainCooldown()
        step = .number
        if failure != .codeExpired { failure = nil }
        unconfirmed = false
        retryLeft = 0
        working = nil
    }

    /// Cancel or leaving the screen: everything is cleared, including the number draft, and any in-flight answer is ignored.
    public mutating func reset() {
        step = .number
        draft = ""
        failure = nil
        holds = []
        working = nil
        unconfirmed = false
        submitted = ""
        startedFrom = nil
        startedUser = nil
        retryLeft = 0
    }
}
