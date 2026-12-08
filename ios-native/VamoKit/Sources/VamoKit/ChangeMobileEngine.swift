import Foundation

public enum ChangeMobileEvent: Sendable, Equatable {
    /// A confirmed change: the caller shows the approved success line and returns to the same Profile.
    case completed(ChangeMobileVerified)
    /// A 401: the caller hands the failure to the session, which signs out; the engine never does.
    case unauthorized(APIError)
}

/// Orchestrates the typed commands over the pure flow. Holds the password and code text only while their step is on screen
/// (the password is cleared as soon as a code is issued or the number entry is left), never replays a possibly applied
/// Verify, never starts anything on its own, and ignores every late answer once the user has edited or left.
@MainActor
public final class ChangeMobileEngine {
    public private(set) var flow: ChangeMobileFlow
    public private(set) var notice: ChangeMobileNotice?
    public private(set) var departed = false
    public var password = "" { didSet { changed() } }
    public var code = "" { didSet { if code != oldValue { notice = nil }; changed() } }
    public var didChange: (@MainActor () -> Void)?

    public let currentPhone: String?
    public let currentText: String
    public let hasPassword: Bool
    private let api: APIClient
    private let live = ChangeMobileLive()
    private let clock: @Sendable () -> Date

    public init(api: APIClient, currentPhone: String?, currentText: String, hasPassword: Bool, allowResend: Bool = true, clock: @escaping @Sendable () -> Date = { Date() }) {
        self.api = api
        self.currentPhone = currentPhone
        self.currentText = currentText
        self.hasPassword = hasPassword
        self.clock = clock
        flow = ChangeMobileFlow(allowResend: allowResend, allowRetryAfterReadback: false)
    }

    private func changed() { didChange?() }

    public var now: Date { clock() }

    // MARK: reads for the views

    public var canStart: Bool { !departed && flow.canStart(hasPassword: hasPassword, passwordFilled: !password.isEmpty, now: now) }
    public var canVerify: Bool { !departed && flow.canVerify(code: code, now: now) }
    public var canResend: Bool { !departed && flow.canResend(now: now) }
    public var canEdit: Bool { !departed && !flow.isBusy }
    public var canCheck: Bool { !departed && flow.unconfirmed && !flow.isBusy }
    public var isStarting: Bool { flow.working?.work == .start }
    public var isVerifying: Bool { flow.working?.work == .verify }
    public var isResending: Bool { flow.working?.work == .resend }
    public var isChecking: Bool { flow.working?.work == .check }

    /// The Send button reads "Send new code" while the last failure told the user their code is gone.
    public var startLabel: String {
        if isStarting { return ChangeMobileCopy.requesting }
        return ChangeMobileCopy.offersNewCode(flow.failure) ? ChangeMobileCopy.sendNew : ChangeMobileCopy.send
    }

    public var verifyLabel: String { isVerifying ? ChangeMobileCopy.verifying : ChangeMobileCopy.verify }
    public var resendLabel: String { isResending ? ChangeMobileCopy.requesting : ChangeMobileCopy.resend }

    public func failureLine(context: ChangeMobileCopy.Context) -> String? {
        guard let failure = flow.failure else { return nil }
        let wait: Int
        switch failure {
        case .resendTooSoon: wait = flow.resendWait(now: now)
        default: wait = flow.holdWait(now: now)
        }
        return ChangeMobileCopy.message(for: failure, context: context, wait: wait)
    }

    /// The Resend wait shown without a failure (the server's `resendAt` gate), in the same approved wording.
    public var resendWaitLine: String? {
        guard flow.sent != nil, flow.failure == nil, flow.allowResend, !flow.unconfirmed else { return nil }
        let wait = flow.resendWait(now: now)
        return wait > 0 ? ChangeMobileCopy.tryAgainLater(seconds: wait) : nil
    }

    public func setDraft(_ text: String) {
        flow.setDraft(text)
        notice = nil
        changed()
    }

    // MARK: actions

    private func event(_ answer: ChangeMobileAnswer<some Sendable & Equatable>) -> ChangeMobileEvent? {
        if answer.failure == .unauthorized, let error = answer.error { return .unauthorized(error) }
        return nil
    }

    public func start() async -> ChangeMobileEvent? {
        guard !departed, let ticket = flow.beginStart(current: currentPhone, hasPassword: hasPassword, passwordFilled: !password.isEmpty, now: now) else { return nil }
        notice = nil
        live.start(ticket.id)
        changed()
        let phone = flow.draft
        let credential = hasPassword ? password : nil
        let answer = await ChangeMobile.start(api, phone: phone, currentPassword: credential, stillCurrent: { [live] in live.isLive(ticket.id) })
        guard live.isLive(ticket.id) else { return nil }
        live.end()
        let applied = flow.finishStart(ticket, answer)
        if applied {
            if answer.value != nil { password = ""; code = "" }
            if case .wrongPassword? = answer.failure { password = "" }
        }
        changed()
        return applied ? event(answer) : nil
    }

    public func resend() async -> ChangeMobileEvent? {
        guard !departed, let sent = flow.sent, let ticket = flow.beginResend(now: now) else { return nil }
        notice = nil
        live.start(ticket.id)
        changed()
        let answer = await ChangeMobile.resend(api, phone: sent.phone, stillCurrent: { [live] in live.isLive(ticket.id) })
        guard live.isLive(ticket.id) else { return nil }
        live.end()
        let applied = flow.finishResend(ticket, answer)
        if applied, answer.value != nil { code = ""; notice = .codeRequested }
        if applied, flow.sent == nil { code = ""; password = "" }
        changed()
        return applied ? event(answer) : nil
    }

    public func verify() async -> ChangeMobileEvent? {
        guard !departed, let sent = flow.sent, let ticket = flow.beginVerify(code: code, now: now) else { return nil }
        notice = nil
        let typed = ChangeMobileFlow.normalizeCode(code)
        live.start(ticket.id)
        changed()
        let answer = await ChangeMobile.verify(api, phone: sent.phone, code: typed, stillCurrent: { [live] in live.isLive(ticket.id) })
        guard live.isLive(ticket.id) else { return nil }
        live.end()
        let applied = flow.finishVerify(ticket, answer)
        if applied, flow.sent == nil { code = ""; password = "" }
        changed()
        guard applied else { return nil }
        if case .done(let verified) = flow.step { return .completed(verified) }
        return event(answer)
    }

    /// Check Profile after an unknown Verify: reads the signed-in account and concludes only from its number.
    public func checkProfile() async -> ChangeMobileEvent? {
        guard !departed, let ticket = flow.beginCheck() else { return nil }
        live.start(ticket.id)
        changed()
        var refreshed: Account?
        var failure: APIError?
        do throws(APIError) { refreshed = try await api.run(.accountMe) } catch { failure = error }
        guard live.isLive(ticket.id) else { return nil }
        live.end()
        let applied = flow.finishCheck(ticket, refreshed: refreshed)
        if applied, flow.sent == nil { code = ""; password = "" }
        changed()
        guard applied else { return nil }
        if case .done(let verified) = flow.step { return .completed(verified) }
        if let failure, failure.isUnauthorized { return .unauthorized(failure) }
        return nil
    }

    /// Edit number / leaving the code step: only the typed number survives.
    public func edit() {
        guard !departed else { return }
        live.end()
        flow.edit()
        password = ""
        code = ""
        notice = nil
        changed()
    }

    /// Leaving the whole flow (Back to Profile, Cancel): everything is cleared and every in-flight answer is ignored.
    public func depart() {
        guard !departed else { return }
        departed = true
        live.end()
        flow.reset()
        password = ""
        code = ""
        notice = nil
        changed()
    }
}
