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

    enum Mode {
        case dev(TokenStore)
        case supabase(SupabaseSignIn)
        case unconfigured
    }

    private(set) var phase: Phase = .loading
    private(set) var signedOutNotice: String?
    private(set) var unread = 0
    private(set) var dataVersion = 0

    func dataChanged() { dataVersion += 1 }
    private(set) var assistantEnabled = false
    let api: APIClient
    let mode: Mode

    init(baseURL: URL = AppConfig.baseURL) {
        if AppConfig.usesDevSignIn {
            let tokens = TokenStore(server: baseURL)
            if AppConfig.resetSessionOnLaunch { tokens.clear() }
            mode = .dev(tokens)
            api = APIClient(baseURL: baseURL) { tokens.read() }
        } else if let supabase = SupabaseSignIn() {
            mode = .supabase(supabase)
            api = APIClient(baseURL: baseURL, token: { await supabase.accessToken() }, refresh: { await supabase.refreshedToken() })
        } else {
            mode = .unconfigured
            api = APIClient(baseURL: baseURL) { nil }
        }
    }

    var account: Account? {
        if case .signedIn(let account) = phase { return account }
        return nil
    }

    private var hasCredentials: Bool {
        switch mode {
        case .dev(let tokens): tokens.read() != nil
        case .supabase(let supabase): supabase.hasSession
        case .unconfigured: false
        }
    }

    func start() async {
        if let email = AppConfig.signInAsOnLaunch, account?.email != email {
            do { try await devSignIn(email: email); return } catch { phase = .unavailable(error); return }
        }
        guard hasCredentials else { phase = .signedOut; return }
        phase = .loading
        await reload()
    }

    func reload() async {
        do {
            if let account = try await api.run(.accountMe) {
                phase = .signedIn(account)
                await afterSignIn()
            } else {
                signOut()
            }
        } catch {
            if error.reason == "identity_conflict" { signOut(notice: error.message); return }
            if case .signedIn = phase { return }
            phase = .unavailable(error)
        }
    }

    func signOut(notice: String) {
        signOut()
        signedOutNotice = notice
    }

    func devSignIn(email: String) async throws(APIError) {
        guard case .dev(let tokens) = mode else { throw APIError(code: "forbidden", message: "Development sign-in is off in this build.", status: 403) }
        let token = try await api.devSignIn(email: email.trimmingCharacters(in: .whitespaces), verify: AppConfig.devAutoVerify, devKey: AppConfig.devKey)
        tokens.save(token)
        guard let account = try await api.run(.accountMe) else {
            tokens.clear()
            throw APIError(code: "unauthorized", message: "Please sign in.", status: 401)
        }
        phase = .signedIn(account)
        await afterSignIn()
    }

    private func afterSignIn() async {
        signedOutNotice = nil
        await refreshUnread()
        assistantEnabled = (try? await api.run(.assistantHistory))?.enabled ?? false
        await registerPendingDevice()
    }

    func refreshUnread() async {
        guard account != nil, let page = try? await api.run(.notificationsList, NotificationsInput(limit: 1)) else { return }
        unread = page.unread
        try? await UNUserNotificationCenter.current().setBadgeCount(page.unread)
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

    func signOut() {
        if let device = UserDefaults.standard.string(forKey: Self.deviceTokenKey), account != nil {
            let bearer: @Sendable () async -> String?
            switch mode {
            case .dev(let tokens): let token = tokens.read(); bearer = { token }
            case .supabase(let supabase): bearer = { await supabase.accessToken() }
            case .unconfigured: bearer = { nil }
            }
            let unregister = APIClient(baseURL: api.baseURL, token: bearer)
            let done: Task<Void, Never> = Task { _ = try? await unregister.run(.devicesUnregister, DeviceTokenInput(token: device)) }
            if case .supabase(let supabase) = mode { Task { await done.value; await supabase.signOut() } }
        } else if case .supabase(let supabase) = mode {
            Task { await supabase.signOut() }
        }
        if case .dev(let tokens) = mode { tokens.clear() }
        unread = 0
        assistantEnabled = false
        phase = .signedOut
        Task { try? await UNUserNotificationCenter.current().setBadgeCount(0) }
    }

    func handle(_ error: APIError) {
        if error.isUnauthorized, account != nil { signOut() }
    }
}
