import Foundation

public protocol SessionVault: Sendable {
    func read() -> String?
    func readRefreshToken() -> String?
    func readExpiresAt() -> Date?
    func replace(refreshToken old: String, with session: AuthSession?) -> Bool
}

public actor TokenRefresher {
    private struct Renewal {
        let old: String
        let task: Task<Result<Refreshed, APIError>, Never>
    }

    private struct Refreshed {
        let token: String?
        let expiresAt: Date?
    }

    private let vault: any SessionVault
    private let renew: @Sendable (String) async throws(APIError) -> AuthSession
    private var running: Renewal?
    private var clockSkewed = false

    public init(vault: any SessionVault, renew: @escaping @Sendable (String) async throws(APIError) -> AuthSession) {
        self.vault = vault
        self.renew = renew
    }

    public func current() async -> String? {
        guard let token = vault.read() else { return nil }
        guard !clockSkewed else { return token }
        guard let expiresAt = vault.readExpiresAt(), expiresAt.timeIntervalSinceNow < 60 else { return token }
        do throws(APIError) {
            return try await refresh()
        } catch {
            return token
        }
    }

    public func refresh() async throws(APIError) -> String? {
        guard let old = vault.readRefreshToken() else { return nil }
        let task: Task<Result<Refreshed, APIError>, Never>
        if let running, running.old == old { task = running.task } else {
            let vault = vault, renew = renew
            task = Task {
                do throws(APIError) {
                    let session = try await renew(old)
                    let token = vault.replace(refreshToken: old, with: session) ? session.token : nil
                    return .success(Refreshed(token: token, expiresAt: session.expiresAt))
                } catch where error.isUnauthorized {
                    _ = vault.replace(refreshToken: old, with: nil)
                    return .success(Refreshed(token: nil, expiresAt: nil))
                } catch {
                    return .failure(error)
                }
            }
            running = Renewal(old: old, task: task)
        }
        let result = await task.value
        if running?.old == old { running = nil }
        let refreshed = try result.get()
        noteClock(refreshed.expiresAt)
        return refreshed.token
    }

    private func noteClock(_ expiresAt: Date?) {
        guard let expiresAt else { return }
        clockSkewed = expiresAt.timeIntervalSinceNow < 60
    }
}
