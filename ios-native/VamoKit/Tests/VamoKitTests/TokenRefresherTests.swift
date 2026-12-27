import Foundation
import Testing
@testable import VamoKit

struct TokenRefresherTests {
    final class Vault: SessionVault, @unchecked Sendable {
        private let lock = NSLock()
        private var session: AuthSession?
        init(_ session: AuthSession?) { self.session = session }
        var stored: AuthSession? { lock.withLock { session } }
        func read() -> String? { stored?.token }
        func readRefreshToken() -> String? { stored?.refreshToken }
        func readExpiresAt() -> Date? { stored?.expiresAt }
        func signIn(_ next: AuthSession?) { lock.withLock { session = next } }
        func replace(refreshToken old: String, with next: AuthSession?) -> Bool {
            lock.withLock {
                guard session?.refreshToken == old else { return false }
                session = next
                return true
            }
        }
    }

    actor Gate {
        private var isOpen = false
        private var waiting: [CheckedContinuation<Void, Never>] = []
        func pass() async { if !isOpen { await withCheckedContinuation { waiting.append($0) } } }
        func open() {
            isOpen = true
            for one in waiting { one.resume() }
            waiting = []
        }
    }

    actor Renewals {
        private(set) var of: [String] = []
        func add(_ old: String) { of.append(old) }
    }

    actor NextSession {
        private var value: AuthSession
        init(_ value: AuthSession) { self.value = value }
        func get() -> AuthSession { value }
        func set(_ next: AuthSession) { value = next }
    }

    static func session(_ name: String, expiresIn seconds: TimeInterval = 10) -> AuthSession {
        AuthSession(token: name, refreshToken: "refresh-\(name)", expiresAt: Date(timeIntervalSinceNow: seconds))
    }

    static let expired = APIError(code: "unauthorized", message: "Please sign in.", status: 401)

    @Test func aTokenThatIsStillGoodIsNotRefreshed() async {
        let refresher = TokenRefresher(vault: Vault(Self.session("anna", expiresIn: 3600)), renew: { (_: String) async throws(APIError) -> AuthSession in throw Self.expired })
        #expect(await refresher.current() == "anna")
    }

    @Test func theSamePersonGetsANewSessionAndTwoCallsShareOneRefresh() async throws {
        let vault = Vault(Self.session("anna")), renewals = Renewals(), next = Self.session("anna2", expiresIn: 3600)
        let refresher = TokenRefresher(vault: vault, renew: { (old: String) async throws(APIError) -> AuthSession in
            await renewals.add(old)
            try? await Task.sleep(for: .milliseconds(100))
            return next
        })
        async let one = refresher.current()
        async let two = refresher.current()
        let tokens = await [one, two]
        #expect(tokens == ["anna2", "anna2"] && vault.stored == next)
        #expect(await renewals.of == ["refresh-anna"])
    }

    @Test func aRefusedRefreshSignsThePersonOutButALostConnectionDoesNot() async throws {
        let refused = Vault(Self.session("anna"))
        #expect(try await TokenRefresher(vault: refused, renew: { (_: String) async throws(APIError) -> AuthSession in throw Self.expired }).refresh() == nil)
        #expect(refused.stored == nil)
        let offline = Vault(Self.session("anna"))
        let lost = TokenRefresher(vault: offline, renew: { (_: String) async throws(APIError) -> AuthSession in throw APIError(code: "network", message: "", status: 0) })
        #expect(await lost.current() == "anna" && offline.stored?.token == "anna")
    }

    @Test(arguments: [true, false], ["bert", nil]) func aRefreshThatEndsAfterTheSignInChangedTouchesNothing(succeeds: Bool, next: String?) async throws {
        let vault = Vault(Self.session("anna")), later = next.map { Self.session($0, expiresIn: 3600) }
        let refresher = TokenRefresher(vault: vault, renew: { (_: String) async throws(APIError) -> AuthSession in
            vault.signIn(later)
            guard succeeds else { throw Self.expired }
            return Self.session("anna2")
        })
        #expect(try await refresher.refresh() == nil)
        #expect(vault.stored == later)
    }

    @Test func theNextPersonNeverGetsTheRefreshThatIsStillRunning() async throws {
        let vault = Vault(Self.session("anna")), started = Gate(), finish = Gate(), renewals = Renewals()
        let refresher = TokenRefresher(vault: vault, renew: { (old: String) async throws(APIError) -> AuthSession in
            await renewals.add(old)
            guard old == "refresh-anna" else { return Self.session("bert2") }
            await started.open()
            await finish.pass()
            return Self.session("anna2")
        })
        let anna = Task { try await refresher.refresh() }
        await started.pass()
        vault.signIn(Self.session("bert"))
        #expect(try await refresher.refresh() == "bert2")
        await finish.open()
        #expect(try await anna.value == nil)
        #expect(vault.stored?.token == "bert2")
        #expect(await renewals.of == ["refresh-anna", "refresh-bert"])
    }

    @Test(arguments: [-24 * 3600.0, -7200.0]) func skewedClockRenewsOnceForTwentyCallsThenStops(offset: TimeInterval) async throws {
        let vault = Vault(Self.session("anna", expiresIn: offset)), renewals = Renewals()
        let refresher = TokenRefresher(vault: vault, renew: { (old: String) async throws(APIError) -> AuthSession in
            await renewals.add(old)
            try? await Task.sleep(for: .milliseconds(50))
            return Self.session("anna2", expiresIn: offset)
        })
        let tokens = await withTaskGroup(of: String?.self, returning: [String?].self) { group in
            for _ in 0..<20 { group.addTask { await refresher.current() } }
            var got: [String?] = []
            for await token in group { got.append(token) }
            return got
        }
        #expect(tokens.allSatisfy { $0 == "anna2" })
        #expect(await renewals.of == ["refresh-anna"])
        #expect(vault.stored?.token == "anna2")
        for _ in 0..<5 { #expect(await refresher.current() == "anna2") }
        #expect(await renewals.of.count == 1)
    }

    @Test func soundClockRenewsSixtySecondsBeforeTheEnd() async throws {
        let renewals = Renewals()
        let near = Vault(Self.session("anna", expiresIn: 50))
        let refresher = TokenRefresher(vault: near, renew: { (old: String) async throws(APIError) -> AuthSession in
            await renewals.add(old)
            return Self.session("anna2", expiresIn: 3600)
        })
        #expect(await refresher.current() == "anna2")
        #expect(await renewals.of == ["refresh-anna"])
        #expect(await refresher.current() == "anna2")
        #expect(await renewals.of.count == 1)
        let far = Vault(Self.session("bert", expiresIn: 70))
        let quiet = TokenRefresher(vault: far, renew: { (old: String) async throws(APIError) -> AuthSession in
            await renewals.add(old)
            return Self.session("bert2", expiresIn: 3600)
        })
        #expect(await quiet.current() == "bert")
        #expect(await renewals.of.count == 1)
    }

    @Test func concurrentRefreshRenewsOnceForEverybodyWaiting() async throws {
        let vault = Vault(Self.session("anna")), renewals = Renewals()
        let refresher = TokenRefresher(vault: vault, renew: { (old: String) async throws(APIError) -> AuthSession in
            await renewals.add(old)
            try? await Task.sleep(for: .milliseconds(50))
            return Self.session("anna2", expiresIn: 3600)
        })
        let tokens = await withTaskGroup(of: String?.self, returning: [String?].self) { group in
            for _ in 0..<10 { group.addTask { try? await refresher.refresh() } }
            var got: [String?] = []
            for await token in group { got.append(token) }
            return got
        }
        #expect(tokens.allSatisfy { $0 == "anna2" })
        #expect(await renewals.of == ["refresh-anna"])
    }

    @Test func reallyEndedSignInWipesAndReadsSignedOut() async throws {
        let vault = Vault(Self.session("anna"))
        let refresher = TokenRefresher(vault: vault, renew: { (_: String) async throws(APIError) -> AuthSession in throw Self.expired })
        #expect(try await refresher.refresh() == nil)
        #expect(vault.stored == nil)
        #expect(await refresher.current() == nil)
    }

    @Test func saneRenewalAfterSkewRestoresClockRenewals() async throws {
        let vault = Vault(Self.session("anna", expiresIn: -24 * 3600)), renewals = Renewals()
        let next = NextSession(Self.session("anna2", expiresIn: -24 * 3600))
        let refresher = TokenRefresher(vault: vault, renew: { (old: String) async throws(APIError) -> AuthSession in
            await renewals.add(old)
            return await next.get()
        })
        #expect(await refresher.current() == "anna2")
        #expect(await refresher.current() == "anna2")
        #expect(await renewals.of.count == 1)
        await next.set(Self.session("anna3", expiresIn: 3600))
        #expect(try await refresher.refresh() == "anna3")
        vault.signIn(Self.session("soon", expiresIn: 10))
        #expect(await refresher.current() == "anna3")
        #expect(await renewals.of.count == 3)
    }
}
