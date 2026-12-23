#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Foundation
import Testing
@testable import VamoKit

final class StubProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: (@Sendable (URLRequest) throws -> (Int, Data))?
    nonisolated(unsafe) static var requests: [URLRequest] = []
    private static let lock = NSLock()

    static func reset(_ handler: @escaping @Sendable (URLRequest) throws -> (Int, Data)) {
        lock.withLock { self.handler = handler; requests = [] }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var request = request
        if request.httpBody == nil, let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                data.append(buffer, count: count)
            }
            stream.close()
            request.httpBody = data
        }
        let handler = Self.lock.withLock { Self.requests.append(request); return Self.handler }
        do {
            let (status, body) = try handler!(request)
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
}

@Suite(.serialized)
struct APIClientTests {
    func client(token: String? = "tok_123") -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { token })
    }

    @Test func postsTheCommandWithTheBearerToken() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"items":[],"unread":3}"#.utf8)) }
        let page = try await client().run(.listNotifications, NotificationsInput(limit: 1))
        #expect(page.unread == 3)
        let request = try #require(StubProtocol.requests.first)
        #expect(request.url?.absoluteString == "http://localhost:3100/v1/notifications?limit=1")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer tok_123")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(request.value(forHTTPHeaderField: "Cookie") == nil)
        #expect(request.httpBody == nil)
    }

    @Test func sendsNoAuthorizationWhenSignedOutAndDecodesNullData() async throws {
        StubProtocol.reset { _ in (200, Data(#"null"#.utf8)) }
        let account = try await client(token: nil).run(.getSignedIn, NoInput())
        #expect(account == nil)
        #expect(StubProtocol.requests.first?.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(StubProtocol.requests.first?.httpBody == nil)
    }

    @Test func surfacesTheServersErrorVerbatim() async {
        StubProtocol.reset { _ in (409, Data(#"{"error":{"code":"conflict","message":"Cancel or finish your booked sessions first.","details":{"n":2}}}"#.utf8)) }
        await #expect(throws: APIError(code: "conflict", message: "Cancel or finish your booked sessions first.", status: 409, details: .object(["n": .number(2)]))) {
            _ = try await client().run(.getSignedIn, NoInput())
        }
    }

    @Test func exposesTheStableReasonAndDetails() async {
        StubProtocol.reset { _ in (400, Data(#"{"error":{"code":"bad_request","message":"That code isn’t right.","details":{"reason":"code_wrong","attemptsLeft":3}}}"#.utf8)) }
        do { _ = try await client().run(.getSignedIn, NoInput()); Issue.record("expected an error") } catch {
            #expect(error.reason == "code_wrong")
            #expect(error.detailNumber("attemptsLeft") == 3)
            #expect(error.detail("missing") == nil)
        }
        #expect(APIError(code: "network", message: "Offline", status: 0).reason == nil)
    }

    @Test func fallsBackToTheWebsWordingWhenTheBodyIsNotJSON() async {
        StubProtocol.reset { _ in (502, Data("<html>Bad gateway</html>".utf8)) }
        await #expect(throws: APIError(code: "internal", message: "Something went wrong.", status: 502)) { _ = try await client().run(.getSignedIn, NoInput()) }
    }

    @Test func reportsNetworkFailuresAndUndecodableData() async throws {
        StubProtocol.reset { _ in throw URLError(.notConnectedToInternet) }
        do { _ = try await client().run(.getSignedIn, NoInput()); Issue.record("expected an error") } catch {
            #expect(error.code == "network" && error.status == 0 && !error.message.isEmpty)
        }
        StubProtocol.reset { _ in (200, Data(#"{"unexpected":true}"#.utf8)) }
        do { _ = try await client().run(.listNotifications, NotificationsInput()); Issue.record("expected an error") } catch {
            #expect(error.code == "decoding" && error.message == "Something went wrong.")
        }
    }

    @Test func privateQRDoesNotDispatchAfterTheViewerChanges() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"state":"sent"}"#.utf8)) }
        let code = try #require(AdultQRCode("abc_Synthetic-QR"))
        await #expect(throws: APIError.superseded) {
            _ = try await client().runPrivate(.connectByQr, code, stillCurrent: { false })
        }
        #expect(StubProtocol.requests.isEmpty)
    }

    @Test func privateQRPostsTheExactCodeWithoutTracingAndDoesNotReplayTheRequest() async throws {
        let code = try #require(AdultQRCode("abc_Synthetic-QR"))
        let tokens = TokenRefreshTests.Tokens(current: "first-viewer", next: "next-viewer")
        let api = TokenRefreshTests().client(tokens)
        StubProtocol.reset { _ in (401, Data(#"{"error":{"code":"unauthorized","message":"abc_Synthetic-QR Synthetic Adult","details":{"reason":"private"}}}"#.utf8)) }
        await #expect(throws: APIError(code: "unauthorized", message: "Something went wrong.", status: 401)) {
            _ = try await api.runPrivate(.connectByQr, code, stillCurrent: { true })
        }
        #expect(StubProtocol.requests.count == 1)
        let request = try #require(StubProtocol.requests.first)
        #expect(request.httpMethod == "POST" && request.url?.path() == "/v1/qr/connect")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer first-viewer")
        #expect(request.value(forHTTPHeaderField: "Cache-Control") == "no-store")
        for header in ["x-vamo-session", "x-vamo-app", "x-vamo-action"] { #expect(request.value(forHTTPHeaderField: header) == nil) }
        #expect(request.httpBody.map { String(decoding: $0, as: UTF8.self) } == #"{"code":"abc_Synthetic-QR"}"#)
        let refreshes = await tokens.refreshes
        #expect(refreshes == 0)
    }

    @Test func devSignInReturnsTheToken() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"data":{"ok":true,"token":"usr_1.123.sig","refreshToken":"usr_1.456.sig","expiresAt":"2026-12-30T09:53:44.514Z"}}"#.utf8)) }
        let session = try await client(token: "ignored").devSignIn(email: "maya@demo.vamoverse.app")
        #expect(session.token == "usr_1.123.sig" && session.refreshToken == "usr_1.456.sig" && session.expiresAt != nil)
        let request = try #require(StubProtocol.requests.first)
        #expect(request.url?.path() == "/api/auth/dev")
        #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(request.httpBody.map { String(decoding: $0, as: UTF8.self) } == #"{"email":"maya@demo.vamoverse.app"}"#)

        _ = try await client(token: "ignored").devSignIn(email: "newbie@demo.vamoverse.app", verify: false, ttlSeconds: 70)
        let body = try #require(StubProtocol.requests.last?.httpBody)
        let json = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(json["verify"] as? Bool == false && json["email"] as? String == "newbie@demo.vamoverse.app" && json["ttlSeconds"] as? Int == 70)
    }
}

extension APIClientTests {
@Suite
struct TokenRefreshTests {
    actor Tokens {
        var current: String?
        var refreshes = 0
        let next: String?
        let failure: APIError?
        init(current: String?, next: String?, failure: APIError? = nil) { self.current = current; self.next = next; self.failure = failure }
        func get() -> String? { current }
        func refresh() throws(APIError) -> String? {
            refreshes += 1
            if let failure { throw failure }
            current = next
            return next
        }
    }

    func client(_ tokens: Tokens, refreshing: Bool = true) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        var refresh: (@Sendable () async throws(APIError) -> String?)?
        if refreshing { refresh = { () async throws(APIError) in try await tokens.refresh() } }
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                         token: { await tokens.get() }, refresh: refresh)
    }

    static let unauthorized = Data(#"{"error":{"code":"unauthorized","message":"Please sign in."}}"#.utf8)

    static func onlyFresh(_ request: URLRequest) -> (Int, Data) {
        request.value(forHTTPHeaderField: "Authorization") == "Bearer fresh" ? (200, Data(#"{"items":[],"unread":4}"#.utf8)) : (401, unauthorized)
    }

    @Test func refreshesOnceAndRetriesWithTheNewToken() async throws {
        StubProtocol.reset(Self.onlyFresh)
        let tokens = Tokens(current: "expired", next: "fresh")
        let page = try await client(tokens).run(.listNotifications, NotificationsInput())
        #expect(page.unread == 4)
        #expect(await tokens.refreshes == 1)
        #expect(StubProtocol.requests.map { $0.value(forHTTPHeaderField: "Authorization") } == ["Bearer expired", "Bearer fresh"])
    }

    @Test func givesUpWhenRefreshFailsOrTheRetryIsAlsoRejected() async {
        StubProtocol.reset { _ in (401, Self.unauthorized) }
        let failed = Tokens(current: "expired", next: nil)
        await #expect(throws: APIError(code: "unauthorized", message: "Please sign in.", status: 401)) { _ = try await client(failed).run(.getSignedIn, NoInput()) }
        #expect(await failed.refreshes == 1)
        #expect(StubProtocol.requests.count == 1)

        StubProtocol.reset { _ in (401, Self.unauthorized) }
        let revoked = Tokens(current: "expired", next: "also-rejected")
        await #expect(throws: APIError.self) { _ = try await client(revoked).run(.getSignedIn, NoInput()) }
        #expect(await revoked.refreshes == 1)
        #expect(StubProtocol.requests.count == 2)
    }

    @Test func aNetworkErrorWhileRefreshingIsNotASignOut() async {
        StubProtocol.reset { _ in (401, Self.unauthorized) }
        let offline = Tokens(current: "expired", next: nil, failure: APIError(code: "network", message: "Can’t reach Vamoverse.", status: 0))
        await #expect(throws: APIError(code: "network", message: "Can’t reach Vamoverse.", status: 0)) { _ = try await client(offline).run(.getSignedIn, NoInput()) }
        #expect(await offline.refreshes == 1)
    }

    @Test func doesNotRefreshWhenSignedOutOrInDevMode() async {
        StubProtocol.reset { _ in (401, Self.unauthorized) }
        let signedOut = Tokens(current: nil, next: "fresh")
        await #expect(throws: APIError.self) { _ = try await client(signedOut).run(.listNotifications, NotificationsInput()) }
        #expect(await signedOut.refreshes == 0)

        let dev = Tokens(current: "dev-token", next: "fresh")
        await #expect(throws: APIError.self) { _ = try await client(dev, refreshing: false).run(.listNotifications, NotificationsInput()) }
        #expect(await dev.refreshes == 0)
        #expect(StubProtocol.requests.count == 2)
    }
}
}
