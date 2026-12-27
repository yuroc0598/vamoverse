import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private actor RotatingTokens {
        var reads = 0
        func get() -> String? {
            reads += 1
            return reads == 1 ? "expired" : "fresh"
        }
    }

    private func rotatingClient(tokens: RotatingTokens) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                         token: { await tokens.get() }, signIn: { 7 })
    }

    @Test func a401ForARotatedTokenRetriesOnceWithTheLiveToken() async throws {
        StubProtocol.reset(APIClientTests.TokenRefreshTests.onlyFresh)
        let tokens = RotatingTokens()
        let page = try await rotatingClient(tokens: tokens).run(.listNotifications, NotificationsInput())
        #expect(page.unread == 4)
        #expect(StubProtocol.requests.map { $0.value(forHTTPHeaderField: "Authorization") } == ["Bearer expired", "Bearer fresh"])
    }

    @Test func errorsCarryTheSignInTheyWereSentUnder() async {
        StubProtocol.reset { _ in (401, APIClientTests.TokenRefreshTests.unauthorized) }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        let api = APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                            token: { "expired" }, signIn: { 7 })
        do {
            _ = try await api.run(.getSignedIn, NoInput())
            Issue.record("expected a throw")
        } catch {
            #expect(error.person == 7)
        }
        let visitor = APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                                token: { "link" })
        do {
            _ = try await visitor.run(.getSignedIn, NoInput())
            Issue.record("expected a throw")
        } catch {
            #expect(error.person == nil)
        }
    }

    @Test func a401ForTheLiveTokenStillSurfaces() async {
        StubProtocol.reset { _ in (401, APIClientTests.TokenRefreshTests.unauthorized) }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        let api = APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                            token: { "expired" }, signIn: { 7 })
        await #expect(throws: APIError(code: "unauthorized", message: "Please sign in.", status: 401, person: 7)) {
            _ = try await api.run(.getSignedIn, NoInput())
        }
        #expect(StubProtocol.requests.count == 1)
    }
}
