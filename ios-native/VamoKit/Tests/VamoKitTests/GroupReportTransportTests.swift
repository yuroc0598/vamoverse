import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private static let saved = Data(#"{"data":{"reported":true,"alreadyReported":false}}"#.utf8)
    private actor Switch {
        private var current = true
        func isCurrent() -> Bool { current }
        func change() { current = false }
    }

    private func submit(_ api: APIClient, reason: GroupReportReason = .harassment, stillCurrent: @escaping @Sendable () async -> Bool = { true }) async -> GroupReportSubmission {
        await GroupReport.submit(api, threadId: "thr_1", reason: reason, stillCurrent: stillCurrent)
    }

    @Test func aReportPostsOneBodyToTheGroupCommandAndSaves() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        let result = await submit(client(), reason: .other)
        #expect(result == GroupReportSubmission(outcome: .saved, error: nil))
        #expect(StubProtocol.requests.count == 1)
        let request = try #require(StubProtocol.requests.first)
        #expect(request.httpMethod == "POST" && request.url?.path() == "/api/commands/messages.reportGroup")
        #expect(request.httpBody.map { String(decoding: $0, as: UTF8.self) }.map { $0.contains(#""threadId":"thr_1""#) && $0.contains(#""reason":"other""#) } == true)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer tok_123")
    }

    @Test func aRepeatReportThatTheServerAlreadyHasStillSaves() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"data":{"reported":true,"alreadyReported":true}}"#.utf8)) }
        let result = await submit(client())
        #expect(result.outcome == .saved && StubProtocol.requests.count == 1)
    }

    @Test func anUnauthorizedAnswerWithARefreshAvailableIsOneReportPostAndNeverARefreshOrReplay() async throws {
        let tokens = TokenRefreshTests.Tokens(current: "first-viewer", next: "fresh")
        let api = TokenRefreshTests().client(tokens)
        StubProtocol.reset { _ in (401, TokenRefreshTests.unauthorized) }
        let result = await submit(api)
        #expect(result.outcome == .unauthorized && result.error?.status == 401)
        #expect(StubProtocol.requests.count == 1)
        #expect(StubProtocol.requests.first?.value(forHTTPHeaderField: "Authorization") == "Bearer first-viewer")
        #expect(await tokens.refreshes == 0)
    }

    private actor CheckCounter {
        private var checks = 0
        let staysCurrentFor: Int
        init(staysCurrentFor: Int) { self.staysCurrentFor = staysCurrentFor }
        func isCurrent() -> Bool { checks += 1; return checks <= staysCurrentFor }
    }

    private actor TokenGate {
        private var releaseContinuation: CheckedContinuation<Void, Never>?
        private var startedContinuation: CheckedContinuation<Void, Never>?
        private var started = false

        func token() async -> String? {
            started = true
            startedContinuation?.resume()
            startedContinuation = nil
            await withCheckedContinuation { releaseContinuation = $0 }
            return "tok_123"
        }

        func waitStarted() async {
            if started { return }
            await withCheckedContinuation { startedContinuation = $0 }
        }

        func release() { releaseContinuation?.resume(); releaseContinuation = nil }
    }

    private final class ContextBox: @unchecked Sendable {
        private let lock = NSLock()
        private var value: GroupContext
        init(_ value: GroupContext) { self.value = value }
        func get() -> GroupContext { lock.withLock { value } }
        func set(_ next: GroupContext) { lock.withLock { value = next } }
    }

    private func gatedClient(_ gate: TokenGate) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { await gate.token() })
    }

    private static let opened = GroupContext(userId: "usr_1", threadId: "thr_1", signInGeneration: 1)

    @Test func aContextThatAlreadyChangedBeforeDispatchSendsNothingAndShowsNothing() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        let result = await submit(client(), stillCurrent: { false })
        #expect(result.outcome == .superseded && result.outcome.message == nil && !result.outcome.isFailure && StubProtocol.requests.isEmpty)
    }

    @Test func aPredicateThatTurnsFalseAfterTheBearerReadSendsNothing() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        let counter = CheckCounter(staysCurrentFor: 1)
        let result = await submit(client(), stillCurrent: { await counter.isCurrent() })
        #expect(result.outcome == .superseded && StubProtocol.requests.isEmpty)
    }

    @Test func aTicketInvalidatedWhileTheBearerIsStillBeingReadSendsNothingEvenWithTheSameContext() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        let gate = TokenGate()
        let live = GroupReportLive()
        live.start(7)
        let context = ContextBox(Self.opened)
        let api = gatedClient(gate)
        let bound = GroupReport.stillCurrent(live: live, id: 7, intended: Self.opened, current: { context.get() })
        let task = Task { await submit(api, stillCurrent: bound) }
        await gate.waitStarted()
        live.end()
        #expect(context.get() == Self.opened)
        await gate.release()
        let result = await task.value
        #expect(result.outcome == .superseded && StubProtocol.requests.isEmpty)
    }

    @Test func aContextChangedWhileTheBearerIsStillBeingReadSendsNothing() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        let gate = TokenGate()
        let live = GroupReportLive()
        live.start(7)
        let context = ContextBox(Self.opened)
        let api = gatedClient(gate)
        let bound = GroupReport.stillCurrent(live: live, id: 7, intended: Self.opened, current: { context.get() })
        let task = Task { await submit(api, stillCurrent: bound) }
        await gate.waitStarted()
        context.set(GroupContext(userId: "usr_1", threadId: "thr_1", signInGeneration: 2))
        await gate.release()
        let result = await task.value
        #expect(result.outcome == .superseded && StubProtocol.requests.isEmpty)
    }

    @Test func aLiveTicketAndAnUnchangedContextStillSendExactlyOnePostAfterASlowBearer() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        let gate = TokenGate()
        let live = GroupReportLive()
        live.start(7)
        let context = ContextBox(Self.opened)
        let api = gatedClient(gate)
        let bound = GroupReport.stillCurrent(live: live, id: 7, intended: Self.opened, current: { context.get() })
        let task = Task { await submit(api, stillCurrent: bound) }
        await gate.waitStarted()
        await gate.release()
        let result = await task.value
        #expect(result.outcome == .saved && StubProtocol.requests.count == 1)
    }

    @Test func aMissingBearerIsADefiniteUnauthorizedWithNoRequest() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        let result = await submit(client(token: nil))
        #expect(result.outcome == .unauthorized && StubProtocol.requests.isEmpty)
    }

    @Test func cancelAndDismissDispatchNothing() async throws {
        StubProtocol.reset { _ in (200, Self.saved) }
        var flow = GroupReportFlow()
        _ = flow.choose(.spam)
        flow.back()
        let afterBack = flow.begin()
        _ = flow.choose(.harassment)
        flow.reset()
        let afterReset = flow.begin()
        #expect(afterBack == nil && afterReset == nil && StubProtocol.requests.isEmpty)
    }

    @Test func eachServerAnswerMapsToOneOutcomeWithExactlyOnePost() async throws {
        let cases: [(Int, String, GroupReportOutcome)] = [
            (429, #"{"error":{"code":"rate_limited","message":"Slow down."}}"#, .retryable),
            (403, #"{"error":{"code":"forbidden","message":"Group admins can\u2019t report their own group.","details":{"reason":"group_admin"}}}"#, .definite),
            (404, #"{"error":{"code":"not_found","message":"Conversation not found."}}"#, .definite),
            (400, #"{"error":{"code":"bad_request","message":"You can report a group from a group chat.","details":{"reason":"not_group"}}}"#, .definite),
            (503, #"{"error":{"code":"unavailable","message":"Try later."}}"#, .unknown),
            (500, #"{"error":{"code":"internal","message":"Oops."}}"#, .unknown),
            (502, "<html>bad gateway</html>", .unknown),
            (200, #"{"data":{"ok":true}}"#, .unknown),
            (200, "not json", .unknown),
        ]
        for (status, body, expected) in cases {
            StubProtocol.reset { _ in (status, Data(body.utf8)) }
            let result = await submit(client())
            #expect(result.outcome == expected, "\(status)")
            #expect(StubProtocol.requests.count == 1, "\(status) is exactly one post, never a retry")
        }
    }

    @Test func aDroppedConnectionIsAnUnknownOutcomeWithOnePost() async throws {
        StubProtocol.reset { _ in throw URLError(.networkConnectionLost) }
        let result = await submit(client())
        #expect(result.outcome == .unknown && StubProtocol.requests.count == 1)
    }
}
