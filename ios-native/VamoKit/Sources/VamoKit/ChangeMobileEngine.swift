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
    public let currentUserId: String?
    public let currentText: String
    public let hasPassword: Bool
    private let api: APIClient
    private let live = ChangeMobileLive()
    private let clock: @Sendable () -> Date
    private let sameViewer: (@MainActor @Sendable () -> Bool)?

    /// `sameViewer` answers whether the signed-in account is still the one the attempt started under; every request, read-back and
    /// late answer is bound to it (and to the live attempt), so a re-sign-in as another account can never send, verify or claim.
    public init(api: APIClient, currentPhone: String?, currentUserId: String? = nil, currentText: String, hasPassword: Bool, allowResend: Bool = true, sameViewer: (@MainActor @Sendable () -> Bool)? = nil, clock: @escaping @Sendable () -> Date = { Date() }) {
        self.api = api
        self.sameViewer = sameViewer
        self.currentPhone = currentPhone
        self.currentUserId = currentUserId
        self.currentText = currentText
        self.hasPassword = hasPassword
        self.clock = clock
        flow = ChangeMobileFlow(allowResend: allowResend, allowRetryAfterReadback: false)
    }

    private func changed() { didChange?() }

    /// Whether the signed-in viewer (account and sign-in generation) is still the one the attempt started under; the screens check it
    /// immediately before a toast, navigation or sign-out hand-off.
    public var viewerIsCurrent: Bool { sameViewer?() ?? true }

    /// Re-checked right after every answer, before any state or event is produced.
    private func viewerChanged(_ id: Int) -> Bool {
        guard !viewerIsCurrent else { return false }
        if live.isLive(id) { depart() }
        return true
    }

    private func current(_ id: Int) -> @Sendable () async -> Bool {
        { [live, sameViewer] in
            guard live.isLive(id) else { return false }
            return await MainActor.run { sameViewer?() ?? true }
        }
    }

    /// A request that was refused before sending because the viewer changed: the flow is abandoned (a late answer never lands).
    private func abandonedByViewer(_ id: Int, _ failure: ChangeMobileFailure?) -> Bool {
        guard failure == .superseded else { return false }
        if live.isLive(id) { depart() }
        return true
    }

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
        if ChangeMobileCopy.offersNewCode(flow.failure) { return ChangeMobileCopy.sendNew }
        return flow.failure == .unknown ? ChangeMobileCopy.tryAgain : ChangeMobileCopy.send
    }

    public var verifyLabel: String { isVerifying ? ChangeMobileCopy.verifying : ChangeMobileCopy.verify }
    public var resendLabel: String { isResending ? ChangeMobileCopy.requesting : ChangeMobileCopy.resend }

    public func failureLine(context: ChangeMobileCopy.Context) -> String? {
        guard let failure = flow.failure else { return nil }
        // A password account whose attempt needs restarting just re-enters the number and password: no sign-in message for it.
        if failure == .reauthRequired, hasPassword { return nil }
        // An unknown Start/Resend is an ambiguous request; only an unknown Verify is the "couldn't confirm the change" outcome.
        let shown: ChangeMobileCopy.Context = failure == .unknown ? (flow.unconfirmed ? .verify : .start) : context
        // The line counts down to the failure's OWN server time, never to another hold's deadline.
        let own: Date?
        switch failure {
        case .rateLimited(let at), .locked(let at), .unavailable(let at), .resendTooSoon(let at): own = at
        default: own = nil
        }
        let wait = own.map { max(0, Int($0.timeIntervalSince(now).rounded(.up))) } ?? 0
        return ChangeMobileCopy.message(for: failure, context: shown, wait: wait)
    }

    /// The Sign in again action exists only for a passwordless account that needs a fresh sign-in.
    public var offersSignIn: Bool { flow.failure == .reauthRequired && !hasPassword }

    private func isWaitFailure(_ failure: ChangeMobileFailure?) -> Bool {
        guard let failure else { return false }
        return ChangeMobileCopy.isWait(failure, context: .verify)
    }

    /// The Resend wait (the server's `resendAt` gate and any wait that blocks Resend), in the approved wording, kept visible
    /// beside "Code requested." and while it blocks; the failure line carries it instead when a timed failure is showing.
    public var resendWaitLine: String? {
        guard flow.sent != nil, flow.allowResend, !flow.unconfirmed, !flow.isExpired(now: now), !isWaitFailure(flow.failure) else { return nil }
        let wait = flow.resendWait(now: now)
        return wait > 0 ? ChangeMobileCopy.tryAgainLater(seconds: wait) : nil
    }

    /// The server wait that blocks this action, kept visible whatever else is on screen (typing a new number, or "Code expired." while a
    /// lock outlasts the challenge); a timed failure line already carries it.
    public func waitLine(for action: ChangeMobileFlow.Action) -> String? {
        let wait = flow.holdWait(for: action, now: now)
        guard wait > 0, !isWaitFailure(flow.failure) else { return nil }
        return ChangeMobileCopy.tryAgainLater(seconds: wait)
    }

    /// Called once per second by the screens: an expired challenge leaves the code step for the existing Start path.
    public func expireIfNeeded() {
        guard !departed, flow.expireIfDue(now: now) else { return }
        code = ""
        password = ""
        notice = nil
        changed()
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
        guard !departed, let ticket = flow.beginStart(current: currentPhone, user: currentUserId, hasPassword: hasPassword, passwordFilled: !password.isEmpty, now: now) else { return nil }
        notice = nil
        live.start(ticket.id)
        changed()
        let phone = flow.draft
        let credential = hasPassword ? password : nil
        let answer = await ChangeMobile.start(api, phone: phone, currentPassword: credential, stillCurrent: current(ticket.id))
        if abandonedByViewer(ticket.id, answer.failure) { return nil }
        guard live.isLive(ticket.id), !viewerChanged(ticket.id) else { return nil }
        live.end()
        let applied = flow.finishStart(ticket, answer)
        if applied {
            if answer.value != nil { password = ""; code = "" }
            // A password is never kept after it was wrong, after the attempt needs restarting, or after an ambiguous request (re-enter it).
            switch answer.failure {
            case .wrongPassword?, .reauthRequired?, .unknown?: password = ""
            default: break
            }
        }
        changed()
        return applied ? event(answer) : nil
    }

    public func resend() async -> ChangeMobileEvent? {
        guard !departed, let sent = flow.sent, let ticket = flow.beginResend(now: now) else { return nil }
        notice = nil
        live.start(ticket.id)
        changed()
        let answer = await ChangeMobile.resend(api, phone: sent.phone, stillCurrent: current(ticket.id))
        if abandonedByViewer(ticket.id, answer.failure) { return nil }
        guard live.isLive(ticket.id), !viewerChanged(ticket.id) else { return nil }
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
        let answer = await ChangeMobile.verify(api, phone: sent.phone, code: typed, expectingUser: flow.startedUser, originalPhone: flow.startedFrom, stillCurrent: current(ticket.id))
        if abandonedByViewer(ticket.id, answer.failure) { return nil }
        guard live.isLive(ticket.id), !viewerChanged(ticket.id) else { return nil }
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
        do throws(APIError) { refreshed = try await api.runBound(.accountMe, NoInput(), stillCurrent: current(ticket.id)) } catch { failure = error }
        if abandonedByViewer(ticket.id, failure.map { ChangeMobile.failure(of: $0, for: .verify) }) { return nil }
        guard live.isLive(ticket.id), !viewerChanged(ticket.id) else { return nil }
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
