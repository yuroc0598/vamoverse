import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private actor Flip {
        private var checks = 0
        let staysCurrentFor: Int
        init(staysCurrentFor: Int) { self.staysCurrentFor = staysCurrentFor }
        func current() -> Bool { checks += 1; return checks <= staysCurrentFor }
    }

    @Test func aBoundCallIsNotDispatchedWhenTheContextAlreadyChanged() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"items":[],"unread":3}"#.utf8)) }
        await #expect(throws: APIError.superseded) {
            _ = try await client().run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { false })
        }
        #expect(StubProtocol.requests.isEmpty)
    }

    @Test func aBoundCallIsNotDispatchedWhenTheContextChangesAfterTheBearerIsRead() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"items":[],"unread":3}"#.utf8)) }
        let flip = Flip(staysCurrentFor: 1)
        await #expect(throws: APIError.superseded) {
            _ = try await client().run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { await flip.current() })
        }
        #expect(StubProtocol.requests.isEmpty)
    }

    @Test func aBoundCallSendsTheOneBearerItReadOnceAndNeverRefreshesOrReplaysOnAnUnauthorizedAnswer() async throws {
        let tokens = TokenRefreshTests.Tokens(current: "first-viewer", next: "next-viewer")
        let api = TokenRefreshTests().client(tokens)
        StubProtocol.reset { _ in (401, TokenRefreshTests.unauthorized) }
        do { _ = try await api.run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { true }); Issue.record("expected a refusal") } catch {
            #expect(error.code == "unauthorized" && error.status == 401 && error.isUnauthorized)
        }
        #expect(StubProtocol.requests.count == 1)
        #expect(StubProtocol.requests.first?.value(forHTTPHeaderField: "Authorization") == "Bearer first-viewer")
        #expect(await tokens.refreshes == 0)
    }

    @Test func aBoundCallKeepsTheServersTypedRefusalAndPostsToTheCommandPath() async throws {
        StubProtocol.reset { _ in (403, Data(#"{"error":{"code":"forbidden","message":"This group has ended.","details":{"reason":"group_ended"}}}"#.utf8)) }
        do { _ = try await client().run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { true }); Issue.record("expected a refusal") } catch {
            #expect(error.code == "forbidden" && error.status == 403 && error.reason == "group_ended" && error.message == "This group has ended." && !error.mayHaveCommitted)
        }
        let request = try #require(StubProtocol.requests.first)
        #expect(request.httpMethod == "GET" && request.url?.absoluteString == "http://localhost:3100/v1/notifications?limit=1")
        #expect(request.httpBody == nil)
    }

    @Test func aBoundCallDecodesTheAnswerAndReportsAnUndecodableOneAsAFailureOfTheResponse() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"items":[],"unread":3}"#.utf8)) }
        let page = try await client().run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { true })
        #expect(page.unread == 3)
        StubProtocol.reset { _ in (200, Data(#"{"unexpected":true}"#.utf8)) }
        do { _ = try await client().run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { true }); Issue.record("expected a decoding failure") } catch {
            #expect(error.code == "decoding" && error.mayHaveCommitted)
        }
    }

    @Test func aBoundCallNeverReplaysALostResponseAndSendsNothingWhenSignedOut() async throws {
        StubProtocol.reset { _ in throw URLError(.networkConnectionLost) }
        do { _ = try await client().run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { true }); Issue.record("expected a network failure") } catch {
            #expect(error.code == "network" && error.mayHaveCommitted)
        }
        #expect(StubProtocol.requests.count == 1)
        StubProtocol.reset { _ in (200, Data(#"{"items":[],"unread":3}"#.utf8)) }
        do { _ = try await client(token: nil).run(.listNotifications, NotificationsInput(limit: 1), stillCurrent: { true }); Issue.record("expected an unauthorized refusal") } catch {
            #expect(error.code == "unauthorized" && error.isUnauthorized)
        }
        #expect(StubProtocol.requests.isEmpty)
    }

    @Test func theGenericRunStillRefreshesAndRetriesAsBefore() async throws {
        StubProtocol.reset(TokenRefreshTests.onlyFresh)
        let tokens = TokenRefreshTests.Tokens(current: "expired", next: "fresh")
        let page = try await TokenRefreshTests().client(tokens).run(.listNotifications, NotificationsInput())
        #expect(page.unread == 4)
        #expect(await tokens.refreshes == 1)
    }
}
