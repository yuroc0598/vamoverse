import Foundation
import Observation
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
    private(set) var unread = 0
    private(set) var dataVersion = 0
    private(set) var signInGeneration = 0
    private(set) var confirmedGeneration = 0

    func dataChanged() { dataVersion += 1 }
    private(set) var assistantEnabled = false
    let api: APIClient
    private let tokens: TokenStore

    init(baseURL: URL = AppConfig.baseURL) {
        let tokens = TokenStore(server: baseURL)
        if AppConfig.resetSessionOnLaunch { tokens.clear() }
        if let junk = AppConfig.seedTokenOnLaunch { tokens.save(junk) }
        if !UserDefaults.standard.bool(forKey: Self.launchedKey) {
            tokens.clear()
            UserDefaults.standard.set(true, forKey: Self.launchedKey)
        }
        self.tokens = tokens
        let refresher = TokenRefresher(tokens: tokens, baseURL: baseURL)
        PhotoCache.shared.configure(token: { await refresher.current() })
        let relay = RefusalRelay()
        api = APIClient(baseURL: baseURL, token: { await refresher.current() }, refresh: { () async throws(APIError) in try await refresher.refresh() },
                        refused: { await relay.refused($0) })
        relay.store = self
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
            let fetched = try await api.run(.accountMe)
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
        guard case .signedIn(let current) = phase, let fresh = try? await api.run(.accountMe), generation == signInGeneration, fresh.userId == current.userId else { return }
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

    func signedIn(_ result: AuthSignedIn, resetting: Bool = false) async {
        resettingPassword = resetting
        signInGeneration += 1
        tokens.save(result.session)
        signedOutNotice = nil
        wantsPhoneStep = false
        choosingPassword = result.next == "setPassword"
        await reload()
    }

    func devSignIn(email: String) async throws(APIError) {
        guard AppConfig.usesDevSignIn else { throw APIError(code: "forbidden", message: "Development sign-in is off in this build.", status: 403) }
        let signedIn = try await api.devSignIn(email: email.trimmingCharacters(in: .whitespaces), verify: AppConfig.devAutoVerify, devKey: AppConfig.devKey,
                                               ttlSeconds: AppConfig.devTokenSeconds)
        signInGeneration += 1
        let generation = signInGeneration
        tokens.save(signedIn)
        let fetched: Account?
        do throws(APIError) {
            fetched = try await api.run(.accountMe)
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
        assistantEnabled = Features.assistant ? (try? await api.run(.assistantHistory))?.enabled ?? false : false
        await registerPendingDevice()
    }

    func refreshUnread() async {
        guard account != nil, let page = try? await api.run(.notificationsList, NotificationsInput(limit: 1)) else { return }
        unread = page.unread
    }

    private static let deviceTokenKey = "VamoDeviceToken"

    func registerDevice(token: String) async {
        UserDefaults.standard.set(token, forKey: Self.deviceTokenKey)
        await registerPendingDevice()
    }

    private func registerPendingDevice() async {
        guard account != nil, let token = UserDefaults.standard.string(forKey: Self.deviceTokenKey) else { return }
        _ = try? await api.run(.devicesRegister, RegisterDeviceInput(token: token, environment: AppConfig.apnsEnvironment))
    }

    private static let unregisterSeconds = 3.0

    nonisolated private static func freshBearer(token: String, refreshToken: String?, expiresAt: Date?, baseURL: URL) async -> String {
        if let refreshToken, let expiresAt, expiresAt.timeIntervalSinceNow < 60,
           let fresh = try? await APIClient(baseURL: baseURL, token: { nil }).run(.authRefresh, AuthRefreshInput(refreshToken: refreshToken)) {
            return fresh.session.token
        }
        return token
    }

    func signOut() {
        signInGeneration += 1
        let generation = signInGeneration
        PhotoCache.shared.clear()
        clearLetIn()
        let device = account != nil ? UserDefaults.standard.string(forKey: Self.deviceTokenKey) : nil
        var awaitsUnregister = false
        if let token = tokens.read() {
            let refreshToken = tokens.readRefreshToken()
            let expiresAt = tokens.readExpiresAt()
            let baseURL = api.baseURL
            awaitsUnregister = device != nil
            Task {
                var bearer = token
                if let device {
                    let unregistered = await Deadline.race(seconds: Self.unregisterSeconds) { () async -> String in
                        await SignOutUnregister.run(
                            refresh: { await Self.freshBearer(token: token, refreshToken: refreshToken, expiresAt: expiresAt, baseURL: baseURL) },
                            unregister: { fresh in _ = try? await APIClient(baseURL: baseURL, token: { [fresh] in fresh }).run(.devicesUnregister, DeviceTokenInput(token: device)) })
                    }
                    bearer = unregistered ?? token
                    if generation == signInGeneration { setIconBadge(0) }
                } else {
                    bearer = await Self.freshBearer(token: token, refreshToken: refreshToken, expiresAt: expiresAt, baseURL: baseURL)
                }
                _ = try? await APIClient(baseURL: baseURL, token: { [bearer] in bearer }).run(.authSignOut, AuthSignOutInput(token: bearer))
            }
        }
        tokens.clear()
        choosingPassword = false
        unread = 0
        assistantEnabled = false
        phase = .signedOut
        if !awaitsUnregister { setIconBadge(0) }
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
private final class RefusalRelay {
    weak var store: SessionStore?
    func refused(_ error: APIError) { store?.refused(error) }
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
                    let result = try await client.run(.authRefresh, AuthRefreshInput(refreshToken: refreshToken))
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
