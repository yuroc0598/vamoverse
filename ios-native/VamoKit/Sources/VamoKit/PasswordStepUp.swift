import Foundation

public struct PasswordProofInput: Encodable, Sendable, Equatable {
    public let currentPassword: String

    public init(currentPassword: String) { self.currentPassword = currentPassword }
}

public struct PasswordCodeVerifyInput: Encodable, Sendable, Equatable {
    public let code: String

    public init(code: String) { self.code = code }
}

public struct PasswordChangeInput: Encodable, Sendable, Equatable {
    public let proof: String
    public let password: String

    public init(proof: String, password: String) {
        self.proof = proof
        self.password = password
    }
}

public struct PasswordProof: Decodable, Sendable, Equatable {
    public let proof: String
    public let expiresAt: Date

    public init(proof: String, expiresAt: Date) {
        self.proof = proof
        self.expiresAt = expiresAt
    }
}

public struct PasswordCodeSent: Decodable, Sendable, Equatable {
    public let phoneText: String?
    public let expiresAt: Date
    public let resendAt: Date
    public let attemptsLeft: Int

    public init(phoneText: String?, expiresAt: Date, resendAt: Date, attemptsLeft: Int) {
        self.phoneText = phoneText
        self.expiresAt = expiresAt
        self.resendAt = resendAt
        self.attemptsLeft = attemptsLeft
    }
}

public struct PasswordChanged: Decodable, Sendable, Equatable {
    public let changed: Bool
    public let signedOutOtherDevices: Int

    public init(changed: Bool, signedOutOtherDevices: Int) {
        self.changed = changed
        self.signedOutOtherDevices = signedOutOtherDevices
    }
}

extension Call where Input == PasswordProofInput, Output == PasswordProof { public static var provePassword: Self { .init(.provePassword) } }
extension Call where Input == NoInput, Output == PasswordCodeSent { public static var sendPasswordCode: Self { .init(.sendPasswordCode) } }
extension Call where Input == PasswordCodeVerifyInput, Output == PasswordProof { public static var verifyPasswordCode: Self { .init(.verifyPasswordCode) } }
extension Call where Input == PasswordChangeInput, Output == PasswordChanged { public static var changePassword: Self { .init(.changePassword) } }

public enum PasswordStepUpStep: Sendable, Equatable { case verify, code, newPassword }

public enum PasswordStepUpEvent: Sendable, Equatable {
    case completed(PasswordChanged)
    case unauthorized(APIError)
}

public enum PasswordStepUp {
    public enum Failure: Sendable, Equatable {
        case wrongPassword(attemptsLeft: Int?)
        case currentPasswordRequired
        case noPassword
        case codeWrong(attemptsLeft: Int?)
        case codeExpired
        case tooManyAttempts
        case noCode
        case locked(retryAt: Date?)
        case resendTooSoon(resendAt: Date?)
        case rateLimited(retryAt: Date?)
        case unavailable(retryAt: Date?)
        case proofExpired
        case proofInvalid
        case setupRequired
        case weakPassword
        case commonPassword
        case mismatch
        case unconfirmed
        case unauthorized
        case unknown
        case superseded
    }

    public static let codeLength = 6
    public static let verifyTitle = "Verify it’s you"
    public static let codeTitle = "Enter the code"
    public static let newPasswordTitle = "New password"
    public static let textMeACode = "Text me a code"

    public static func maskedPhone(_ text: String?) -> String? {
        guard let text, !text.isEmpty else { return nil }
        guard let range = text.range(of: #"\d{3}-\d{4}$"#, options: .regularExpression) else { return text }
        return text.replacingCharacters(in: range, with: "•••-" + text.suffix(4))
    }
    public static let passwordHint = "Use at least 8 characters. A longer password is stronger."
    public static let staySignedIn = "You’ll stay signed in here. Your other devices will be signed out."
    public static let changed = "Password updated"

    private struct Row { let status: Int; let code: String }

    private static let rows: [String: Row] = [
        "wrong_password": Row(status: 400, code: "bad_request"),
        "current_password_required": Row(status: 400, code: "bad_request"),
        "no_password": Row(status: 400, code: "bad_request"),
        "code_wrong": Row(status: 400, code: "bad_request"),
        "code_expired": Row(status: 400, code: "bad_request"),
        "too_many_attempts": Row(status: 400, code: "bad_request"),
        "no_code": Row(status: 400, code: "bad_request"),
        "code_locked": Row(status: 429, code: "rate_limited"),
        "resend_too_soon": Row(status: 429, code: "rate_limited"),
        "rate_limited": Row(status: 429, code: "rate_limited"),
        "auth_unavailable": Row(status: 503, code: "unavailable"),
        "proof_expired": Row(status: 403, code: "forbidden"),
        "proof_invalid": Row(status: 403, code: "forbidden"),
        "setup_required": Row(status: 403, code: "forbidden"),
        "weak_password": Row(status: 400, code: "bad_request"),
        "common_password": Row(status: 400, code: "bad_request"),
    ]

    public static func failure(of error: APIError) -> Failure {
        if error.isSuperseded { return .superseded }
        if error.status == 401 { return .unauthorized }
        guard let reason = error.reason, let row = rows[reason] else { return .unknown }
        let status = error.isInvalidInput ? 400 : error.status
        let code = error.isInvalidInput ? "bad_request" : error.code
        guard row.status == status, row.code == code else { return .unknown }
        switch reason {
        case "wrong_password": return .wrongPassword(attemptsLeft: ChangeMobile.count(error, "attemptsLeft"))
        case "current_password_required": return .currentPasswordRequired
        case "no_password": return .noPassword
        case "code_wrong": return .codeWrong(attemptsLeft: ChangeMobile.count(error, "attemptsLeft"))
        case "code_expired": return .codeExpired
        case "too_many_attempts": return .tooManyAttempts
        case "no_code": return .noCode
        case "code_locked": return .locked(retryAt: ChangeMobile.date(error, "retryAt"))
        case "resend_too_soon": return .resendTooSoon(resendAt: ChangeMobile.date(error, "resendAt"))
        case "rate_limited": return .rateLimited(retryAt: ChangeMobile.date(error, "retryAt"))
        case "auth_unavailable": return .unavailable(retryAt: ChangeMobile.date(error, "retryAt"))
        case "proof_expired": return .proofExpired
        case "proof_invalid": return .proofInvalid
        case "setup_required": return .setupRequired
        case "weak_password": return .weakPassword
        case "common_password": return .commonPassword
        default: return .unknown
        }
    }

    public static func waitSeconds(until date: Date?, now: Date) -> Int {
        guard let date else { return 0 }
        return max(0, Int(date.timeIntervalSince(now).rounded(.up)))
    }

    public static func clock(_ seconds: Int) -> String { "\(seconds / 60):" + (seconds % 60 < 10 ? "0" : "") + "\(seconds % 60)" }

    public static func waitDate(of failure: Failure) -> Date? {
        switch failure {
        case .locked(let date), .rateLimited(let date), .unavailable(let date): date
        case .resendTooSoon(let date): date
        default: nil
        }
    }

    private static func waitLine(date: Date?, message: String?, now: Date) -> String? {
        let seconds = waitSeconds(until: date, now: now)
        if seconds > 0 { return "Try again later · \(clock(seconds))" }
        return date == nil ? (message ?? "Try again later.") : nil
    }

    public static func line(for failure: Failure, message: String?, now: Date) -> String? {
        switch failure {
        case .wrongPassword, .currentPasswordRequired: "That password didn’t match."
        case .codeWrong: "That code didn’t match. Check it and try again."
        case .codeExpired, .tooManyAttempts, .noCode: "That code expired. Request a new code."
        case .weakPassword: "Use at least 8 characters."
        case .commonPassword: message ?? "Choose a password that is harder to guess."
        case .mismatch: PasswordChange.mismatchMessage
        case .proofExpired, .proofInvalid: "Verify it’s you again to continue."
        case .unconfirmed: "We couldn’t confirm the change. Verify again to be sure."
        case .noPassword: "This account has no password yet. Text me a code instead."
        case .setupRequired: message ?? "Finish setting up your account to continue."
        case .locked(let date), .rateLimited(let date), .unavailable(let date): waitLine(date: date, message: message, now: now)
        case .resendTooSoon: nil
        case .unauthorized, .superseded: nil
        case .unknown: message ?? "Something went wrong."
        }
    }
}

@MainActor
public final class PasswordStepUpEngine {
    public private(set) var step: PasswordStepUpStep = .verify
    public private(set) var failure: PasswordStepUp.Failure?
    public private(set) var sent: PasswordCodeSent?
    public private(set) var isBusy = false
    public private(set) var departed = false
    public private(set) var finished = false
    public var currentPassword = "" { didSet { if currentPassword != oldValue { edited() } } }
    public var code = "" { didSet { if code != oldValue { edited() } } }
    public var newPassword = "" { didSet { if newPassword != oldValue { edited() } } }
    public var confirmPassword = "" { didSet { if confirmPassword != oldValue { edited() } } }
    public var didChange: (@MainActor () -> Void)?

    public let hasPassword: Bool
    private let api: APIClient
    private let live = ChangeMobileLive()
    private let clock: @Sendable () -> Date
    private let sameViewer: (@MainActor @Sendable () -> Bool)?
    private var proof: PasswordProof?
    private var lastError: APIError?
    private var ticketCounter = 0

    public init(api: APIClient, hasPassword: Bool, sameViewer: (@MainActor @Sendable () -> Bool)? = nil, clock: (@Sendable () -> Date)? = nil) {
        self.api = api
        self.hasPassword = hasPassword
        self.sameViewer = sameViewer
        let fallback: @Sendable () -> Date = { [api] in api.serverNow() }
        self.clock = clock ?? fallback
    }

    public var now: Date { clock() }

    private func changed() { didChange?() }

    private func edited() {
        if failure != nil, !isWaitFailure { failure = nil; lastError = nil }
        changed()
    }

    private var isWaitFailure: Bool {
        switch failure {
        case .locked, .rateLimited, .unavailable, .resendTooSoon: true
        default: false
        }
    }

    public var viewerIsCurrent: Bool { sameViewer?() ?? true }

    private var proofUsable: Bool { proof != nil }

    public var resendWait: Int {
        let fromSent = PasswordStepUp.waitSeconds(until: sent?.resendAt, now: now)
        let fromFailure = failure.flatMap(PasswordStepUp.waitDate(of:)).map { PasswordStepUp.waitSeconds(until: $0, now: now) } ?? 0
        return max(fromSent, fromFailure)
    }

    public var canVerifyPassword: Bool { active && step == .verify && hasPassword && !currentPassword.isEmpty && failureWait == 0 }
    public var canSendCode: Bool { active && (step == .verify || step == .code) && resendWait == 0 }
    public var canVerifyCode: Bool { active && step == .code && code.count == PasswordStepUp.codeLength && sent != nil && failureWait == 0 }
    public var canSave: Bool { active && step == .newPassword && !newPassword.isEmpty && !confirmPassword.isEmpty }

    private var active: Bool { !isBusy && !departed && !finished }

    private var failureWait: Int {
        guard let date = failure.flatMap(PasswordStepUp.waitDate(of:)) else { return 0 }
        if case .resendTooSoon? = failure { return 0 }
        return PasswordStepUp.waitSeconds(until: date, now: now)
    }

    public var resendLabel: String { resendWait > 0 ? SignInCopy.resendIn(resendWait) : SignInCopy.resendCode }

    public var failureLine: String? { failure.flatMap { PasswordStepUp.line(for: $0, message: lastError?.plainMessage, now: now) } }

    public var phoneText: String? { sent?.phoneText }

    public func depart() {
        departed = true
        live.end()
        scrub()
        changed()
    }

    private func scrub() {
        proof = nil
        currentPassword = ""
        code = ""
        newPassword = ""
        confirmPassword = ""
    }

    public func back() {
        guard !departed, !finished else { return }
        switch step {
        case .verify: break
        case .code:
            code = ""
            step = .verify
        case .newPassword:
            proof = nil
            newPassword = ""
            confirmPassword = ""
            code = ""
            step = .verify
        }
        failure = nil
        lastError = nil
        changed()
    }

    private func begin() -> Int {
        ticketCounter += 1
        live.start(ticketCounter)
        isBusy = true
        failure = isWaitFailure ? failure : nil
        changed()
        return ticketCounter
    }

    private func current(_ id: Int) -> @Sendable () async -> Bool {
        { [live, sameViewer] in
            guard live.isLive(id) else { return false }
            return await MainActor.run { sameViewer?() ?? true }
        }
    }

    private func ticket(_ id: Int) -> @Sendable () async -> Bool {
        { [live] in live.isLive(id) }
    }

    private func settle(_ id: Int, _ error: APIError? = nil, allowingViewerDrift: Bool = false) -> Bool {
        isBusy = false
        guard live.isLive(id), !departed else { changed(); return false }
        live.end()
        if let error, error.isSuperseded { depart(); return false }
        if !viewerIsCurrent {
            depart()
            return allowingViewerDrift && error == nil
        }
        return true
    }

    private func record(_ error: APIError) -> PasswordStepUpEvent? {
        let mapped = PasswordStepUp.failure(of: error)
        lastError = error
        failure = mapped
        changed()
        return mapped == .unauthorized ? .unauthorized(error) : nil
    }

    public func verifyPassword() async -> PasswordStepUpEvent? {
        guard canVerifyPassword else { return nil }
        let id = begin()
        let result: Result<PasswordProof, APIError>
        do throws(APIError) { result = .success(try await api.run(.provePassword, PasswordProofInput(currentPassword: currentPassword), stillCurrent: current(id))) } catch { result = .failure(error) }
        switch result {
        case .success(let granted):
            guard settle(id) else { return nil }
            proof = granted
            currentPassword = ""
            failure = nil
            lastError = nil
            step = .newPassword
            changed()
            return nil
        case .failure(let error):
            guard settle(id, error) else { return nil }
            return recordPasswordFailure(error)
        }
    }

    private func recordPasswordFailure(_ error: APIError) -> PasswordStepUpEvent? {
        let event = record(error)
        if case .noPassword? = failure { currentPassword = "" }
        return event
    }

    public func sendCode() async -> PasswordStepUpEvent? {
        guard canSendCode else { return nil }
        let id = begin()
        let result: Result<PasswordCodeSent, APIError>
        do throws(APIError) { result = .success(try await api.run(.sendPasswordCode, NoInput(), stillCurrent: current(id))) } catch { result = .failure(error) }
        switch result {
        case .success(let issued):
            guard settle(id) else { return nil }
            sent = issued
            code = ""
            failure = nil
            lastError = nil
            if step == .verify { step = .code }
            changed()
            return nil
        case .failure(let error):
            guard settle(id, error) else { return nil }
            return record(error)
        }
    }

    public func verifyCode() async -> PasswordStepUpEvent? {
        guard canVerifyCode else { return nil }
        let id = begin()
        let entered = code
        let result: Result<PasswordProof, APIError>
        do throws(APIError) { result = .success(try await api.run(.verifyPasswordCode, PasswordCodeVerifyInput(code: entered), stillCurrent: current(id))) } catch { result = .failure(error) }
        switch result {
        case .success(let granted):
            guard settle(id) else { return nil }
            proof = granted
            code = ""
            sent = nil
            failure = nil
            lastError = nil
            step = .newPassword
            changed()
            return nil
        case .failure(let error):
            guard settle(id, error) else { return nil }
            code = ""
            return record(error)
        }
    }

    public func save() async -> PasswordStepUpEvent? {
        guard canSave else { return nil }
        guard let held = proof, proofUsable else {
            expireToVerify(.proofExpired)
            return nil
        }
        if let local = PasswordChange.failure(current: "", new: newPassword, confirm: confirmPassword, hasPassword: false) {
            failure = local == .weak ? .weakPassword : .mismatch
            lastError = nil
            changed()
            return nil
        }
        let id = begin()
        let password = newPassword
        let result: Result<PasswordChanged, APIError>
        do throws(APIError) { result = .success(try await api.run(.changePassword, PasswordChangeInput(proof: held.proof, password: password), stillCurrent: ticket(id))) } catch { result = .failure(error) }
        switch result {
        case .success(let done):
            guard settle(id, allowingViewerDrift: true) else { return nil }
            finished = true
            live.end()
            scrub()
            failure = nil
            changed()
            return .completed(done)
        case .failure(let error):
            guard settle(id, error) else { return nil }
            let mapped = PasswordStepUp.failure(of: error)
            switch mapped {
            case .proofExpired, .proofInvalid:
                lastError = error
                expireToVerify(mapped)
                return nil
            case .weakPassword, .commonPassword, .rateLimited, .unavailable, .locked, .setupRequired:
                return record(error)
            case .unauthorized:
                return record(error)
            default:
                lastError = error
                expireToVerify(.unconfirmed)
                return nil
            }
        }
    }

    private func expireToVerify(_ reason: PasswordStepUp.Failure) {
        proof = nil
        newPassword = ""
        confirmPassword = ""
        code = ""
        step = .verify
        failure = reason
        changed()
    }
}
