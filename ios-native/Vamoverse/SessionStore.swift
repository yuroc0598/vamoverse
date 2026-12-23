import Foundation
import Observation
import UIKit
import UserNotifications
import VamoKit

@MainActor @Observable
final class SessionStore {
    enum Phase: Equatable {
        case loading
        case signedOut
        case signedIn(Account)
        case unavailable(APIError)
    }

    private(set) var phase: Phase = .loading
    private(set) var signedOutNotice: String?
    private(set) var choosingPassword = false
    private(set) var resettingPassword = false
    private(set) var retainedPhone: String?
    private(set) var unread = 0
    private(set) var dataVersion = 0
    private(set) var signInGeneration = 0
    private(set) var confirmedGeneration = 0

    func dataChanged() { dataVersion += 1 }
    private(set) var assistantEnabled = false
    let api: APIClient
    private let tokens: TokenStore
    private let proofs: SignOutProofStore
    private var flushingSignOuts = false
    private var proofChain: Task<Void, Never>?

    init(baseURL: URL = AppConfig.baseURL) {
        let tokens = TokenStore(server: baseURL)
        let proofs = SignOutProofStore(server: baseURL)
        if AppConfig.resetSessionOnLaunch { tokens.clear() }
        if let junk = AppConfig.seedTokenOnLaunch { tokens.save(junk) }
        if !UserDefaults.standard.bool(forKey: Self.launchedKey) {
            tokens.clear()
            proofs.update { $0.retire(now: Date()) }
            UserDefaults.standard.set(true, forKey: Self.launchedKey)
        }
        self.tokens = tokens
        self.proofs = proofs
        let refresher = TokenRefresher(tokens: tokens, baseURL: baseURL)
        PhotoCache.shared.configure(token: { await refresher.current() })
        let relay = RefusalRelay()
        api = APIClient(baseURL: baseURL, token: { await refresher.current() }, refresh: { () async throws(APIError) in try await refresher.refresh() },
                        refused: { await relay.refused($0) }, askAgain: SessionStore.confirmResend, signIn: { await relay.signIn() })
        relay.store = self
    }

    nonisolated static func confirmResend(_ message: String) async -> Bool {
        await withCheckedContinuation { resume in
            Task { @MainActor in
                let question = ResendQuestion(resume)
                guard let top = topViewController() else { question.answer(false); return }
                let alert = UIAlertController(title: "Send it again?", message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "Back", style: .cancel) { _ in question.answer(false) })
                alert.addAction(UIAlertAction(title: "Send again", style: .default) { _ in question.answer(true) })
                top.present(alert, animated: true)
                guard alert.presentingViewController != nil else { question.answer(false); return }
                while alert.presentingViewController != nil { try? await Task.sleep(for: .milliseconds(500)) }
                try? await Task.sleep(for: .seconds(1))
                question.answer(false)
            }
        }
    }

    private static func topViewController() -> UIViewController? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
        var top = windows.first { $0.isKeyWindow }?.rootViewController
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    private(set) var setupRequired = 0

    private(set) var letIn = LetInFeedback()
    private(set) var letInPositions: [String: Int] = [:]

    @discardableResult
    func recordLetIn(rowKey: String, position: Int, output: JSONValue?) -> LetInOutcome {
        let result = letIn.record(rowKey: rowKey, output: output)
        if result.confirmation != nil { letInPositions[rowKey] = max(0, position) }
        return result
    }

    func clearLetIn() {
        guard !letIn.lines.isEmpty || !letInPositions.isEmpty else { return }
        letIn.clear()
        letInPositions = [:]
    }

    fileprivate func refused(_ error: APIError) {
        guard error.reason == "setup_required", let account, (account.next ?? "done") == "done", account.onboarded, !choosingPassword else { return }
        setupRequired += 1
    }

    var account: Account? {
        if case .signedIn(let account) = phase { return account }
        return nil
    }

    private static let launchedKey = "VamoHasLaunched"

    var hasCredentials: Bool { tokens.read() != nil }

    func start() async {
        Task { await flushSignOutProofs() }
        if let email = AppConfig.signInAsOnLaunch, account?.email != email {
            do { try await devSignIn(email: email); return } catch { phase = .unavailable(error); return }
        }
        guard hasCredentials else { phase = .signedOut; return }
        phase = .loading
        await reload()
    }

    func reload() async {
        let generation = signInGeneration
        do {
            let fetched = try await api.run(.getSignedIn, NoInput())
            guard generation == signInGeneration else { return }
            if let account = fetched {
                enter(account, generation: generation)
                await afterSignIn()
            } else {
                signOut()
            }
        } catch {
            guard generation == signInGeneration else { return }
            if error.reason == "identity_conflict" || error.isUnauthorized { signOut(notice: error.message); return }
            if case .signedIn = phase { return }
            phase = .unavailable(error)
        }
    }

    private func enter(_ account: Account, generation: Int) {
        if case .signedIn(let previous) = phase, previous.userId != account.userId {
            PhotoCache.shared.clear()
            clearLetIn()
        }
        phase = .signedIn(account)
        confirmedGeneration = generation
        syncIconBadge(generation: generation)
    }

    private var iconBadgeChain: Task<Void, Never>?

    private func setIconBadge(_ count: Int) {
        let previous = iconBadgeChain
        iconBadgeChain = Task {
            await previous?.value
            try? await UNUserNotificationCenter.current().setBadgeCount(count)
        }
    }

    private func syncIconBadge(generation: Int) {
        guard generation == signInGeneration, let account, let count = AppIconBadge.count(iconCount: account.iconCount) else { return }
        setIconBadge(count)
    }

    func refreshAccount() async {
        let generation = signInGeneration
        guard case .signedIn(let current) = phase, let fresh = try? await api.run(.getSignedIn, NoInput()), generation == signInGeneration, fresh.userId == current.userId else { return }
        if fresh != current { enter(fresh, generation: generation) } else { confirmedGeneration = generation }
        syncIconBadge(generation: generation)
    }

    private(set) var wantsPhoneStep = false

    func useDifferentNumber() {
        signOut()
        wantsPhoneStep = true
    }

    func signOut(notice: String) {
        signOut()
        signedOutNotice = notice
    }

    func settleSignedOut(notice: String, phone: String?) {
        if phase != .signedOut { signOut() }
        signedOutNotice = notice
        retainedPhone = phone
    }

    func signedIn(_ result: AuthSignedIn, resetting: Bool = false) async {
        if case .signedIn = phase { phase = .loading }
        resettingPassword = resetting
        signInGeneration += 1
        tokens.save(result.session)
        signedOutNotice = nil
        retainedPhone = nil
        wantsPhoneStep = false
        choosingPassword = result.next == "setPassword"
        await reload()
    }

    func devSignIn(email: String) async throws(APIError) {
        guard AppConfig.usesDevSignIn else { throw APIError(code: "forbidden", message: "Development sign-in is off in this build.", status: 403) }
        let contact = email.trimmingCharacters(in: .whitespaces)
        let signedIn: AuthSession
        if contact.contains("@") {
            signedIn = try await api.devSignIn(email: contact, verify: AppConfig.devAutoVerify, devKey: AppConfig.devKey,
                                               ttlSeconds: AppConfig.devTokenSeconds)
        } else {
            signedIn = try await api.devSignInPhone(phone: contact, verify: AppConfig.devAutoVerify, devKey: AppConfig.devKey,
                                                    ttlSeconds: AppConfig.devTokenSeconds)
        }
        signInGeneration += 1
        let generation = signInGeneration
        tokens.save(signedIn)
        let fetched: Account?
        do throws(APIError) {
            fetched = try await api.run(.getSignedIn, NoInput())
        } catch {
            guard generation == signInGeneration else { return }
            throw error
        }
        guard generation == signInGeneration else { return }
        guard let account = fetched else {
            tokens.clear()
            throw APIError(code: "unauthorized", message: "Please sign in.", status: 401)
        }
        enter(account, generation: generation)
        await afterSignIn()
    }

    private func afterSignIn() async {
        signedOutNotice = nil
        guard let account, (account.next ?? "done") == "done", account.onboarded, !choosingPassword else { return }
        await refreshUnread()
        assistantEnabled = Features.assistant ? (try? await api.run(.listAssistantMessages, NoInput()))?.enabled ?? false : false
        await registerPendingDevice()
    }

    func refreshUnread() async {
        guard account != nil, let page = try? await api.run(.listNotifications, NotificationsInput(limit: 1)) else { return }
        unread = page.unread
    }

    private static let deviceTokenKey = "VamoDeviceToken"

    func registerDevice(token: String) async {
        UserDefaults.standard.set(token, forKey: Self.deviceTokenKey)
        await registerPendingDevice()
    }

    private func registerPendingDevice() async {
        let previous = proofChain
        let work = Task {
            await previous?.value
            await registerAndRememberProof()
        }
        proofChain = work
        await work.value
    }

    private func registerAndRememberProof() async {
        let generation = signInGeneration
        guard account != nil else { return }
        guard let token = UserDefaults.standard.string(forKey: Self.deviceTokenKey) else {
            await mintSignOutProof()
            return
        }
        let registered = try? await api.run(.registerDevice, RegisterDeviceInput(token: token, environment: AppConfig.apnsEnvironment))
        if let registered {
            rememberSignOutProof(registered.signOutProof, generation: generation)
        } else {
            await mintSignOutProof()
        }
    }

    private func rememberSignOutProof(_ issued: SignOutProofIssued?, generation: Int) {
        guard let issued, generation == signInGeneration, account != nil else { return }
        let grant = SignOutGrant(proof: issued.proof, expiresAt: issued.expiresAt, server: api.baseURL.absoluteString)
        proofs.update { $0.adopt(grant) }
    }

    private func mintSignOutProof() async {
        let generation = signInGeneration
        guard account != nil else { return }
        let device = UserDefaults.standard.string(forKey: Self.deviceTokenKey)
        guard let reply = try? await api.run(.getSignOutProof, AuthSignOutProofInput(deviceToken: device)) else { return }
        rememberSignOutProof(reply.signOutProof, generation: generation)
    }

    func flushSignOutProofs() async {
        guard !flushingSignOuts else { return }
        flushingSignOuts = true
        defer { flushingSignOuts = false }
        let baseURL = api.baseURL
        let now = Date()
        proofs.update { $0.prune(now: now) }
        for grant in proofs.read().due(now: now, server: baseURL.absoluteString) {
            var failure: APIError?
            do throws(APIError) {
                _ = try await APIClient(baseURL: baseURL, token: { nil }).run(.signOutWithProof, SignOutWithProofInput(proof: grant.proof))
            } catch {
                failure = error
            }
            if SignOutProofPolicy.disposition(failure) != .retry { proofs.update { $0.settle(grant.proof) } }
        }
    }

    private static let signOutBadgeSeconds = 3.0

    func signOut() {
        signInGeneration += 1
        let generation = signInGeneration
        retainedPhone = nil
        PhotoCache.shared.clear()
        clearLetIn()
        let device = account != nil ? UserDefaults.standard.string(forKey: Self.deviceTokenKey) : nil
        let proofStore = proofs
        let retired = proofStore.update { $0.retire(now: Date()) }
        let proof = retired.flatMap { $0.expiresAt > Date() ? $0.proof : nil }
        let sessionOnly = tokens.read().map { SignOutRequest.input(refreshToken: tokens.readRefreshToken(), accessToken: $0, deviceToken: nil) }
        var awaitsSignOut = false
        if proof != nil || sessionOnly != nil {
            let baseURL = api.baseURL
            let waits = device != nil
            awaitsSignOut = waits
            Task {
                let request = Task.detached { () async -> Bool in
                    let client = APIClient(baseURL: baseURL, token: { nil })
                    let finished = await SignOutDelivery.run(
                        proof: proof,
                        sendProof: { (proof: String) async -> APIError? in
                            do throws(APIError) {
                                _ = try await client.run(.signOutWithProof, SignOutWithProofInput(proof: proof))
                                return nil
                            } catch {
                                return error
                            }
                        },
                        sendSessionOnly: { if let sessionOnly { _ = try? await client.run(.signOut, sessionOnly) } })
                    if finished, let retired { proofStore.update { $0.settle(retired.proof) } }
                    return true
                }
                if waits {
                    _ = await Deadline.race(seconds: Self.signOutBadgeSeconds) { await request.value }
                    if generation == signInGeneration { setIconBadge(0) }
                }
            }
        }
        tokens.clear()
        choosingPassword = false
        unread = 0
        assistantEnabled = false
        phase = .signedOut
        if !awaitsSignOut { setIconBadge(0) }
    }

    func passwordSaved() async {
        choosingPassword = false
        resettingPassword = false
        await reload()
    }

    func handle(_ error: APIError) {
        if error.isUnauthorized, account != nil { signOut() }
    }
}

@MainActor
private final class ResendQuestion {
    private var resume: CheckedContinuation<Bool, Never>?
    init(_ resume: CheckedContinuation<Bool, Never>) { self.resume = resume }

    func answer(_ again: Bool) {
        resume?.resume(returning: again)
        resume = nil
    }
}

@MainActor
private final class RefusalRelay {
    weak var store: SessionStore?
    func refused(_ error: APIError) { store?.refused(error) }
    func signIn() -> Int { store?.signInGeneration ?? 0 }
}

actor TokenRefresher {
    private let tokens: TokenStore
    private let baseURL: URL
    private var running: Task<Result<String?, APIError>, Never>?

    init(tokens: TokenStore, baseURL: URL) {
        self.tokens = tokens
        self.baseURL = baseURL
    }

    func current() async -> String? {
        guard let token = tokens.read() else { return nil }
        guard let expiresAt = tokens.readExpiresAt(), expiresAt.timeIntervalSinceNow < 60 else { return token }
        do throws(APIError) {
            return try await refresh()
        } catch {
            return token
        }
    }

    func refresh() async throws(APIError) -> String? {
        let task: Task<Result<String?, APIError>, Never>
        if let running {
            task = running
        } else {
            let tokens = tokens
            let baseURL = baseURL
            task = Task {
                guard let refreshToken = tokens.readRefreshToken() else { return .success(nil) }
                let client = APIClient(baseURL: baseURL, token: { nil })
                do throws(APIError) {
                    let result = try await client.run(.refreshSession, AuthRefreshInput(refreshToken: refreshToken))
                    tokens.save(result.session)
                    return .success(result.session.token)
                } catch where error.isUnauthorized {
                    tokens.clear()
                    return .success(nil)
                } catch {
                    return .failure(error)
                }
            }
            running = task
        }
        let result = await task.value
        running = nil
        return try result.get()
    }
}
