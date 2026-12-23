#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Foundation
import Testing
@testable import VamoKit

extension Call where Input == NoInput, Output == Ignored {
    static var clearAssistantTest: Call<NoInput, Ignored> { .init(.clearAssistant) }
}


final class V1StubProtocol: URLProtocol, @unchecked Sendable {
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
struct V1TransportTests {
    func client(token: String? = "tok_123") -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [V1StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { token })
    }

    @Test func getEncodesPathAndQuery() async throws {
        V1StubProtocol.reset { _ in (200, Data(#"{"level":null,"people":[],"sessions":[]}"#.utf8)) }
        let input = FindSearchInput(what: ["lesson"], forPlayer: .player("p1"), q: "tennis", minPriceCents: 100)
        _ = try await client().run(.search, input)
        let request = try #require(V1StubProtocol.requests.first)
        #expect(request.httpMethod == "GET")
        let url = try #require(request.url?.absoluteString)
        #expect(url.hasPrefix("http://localhost:3100/v1/search?"))
        #expect(url.contains("what=lesson") && url.contains("forPlayerId=p1") && url.contains("q=tennis") && url.contains("minPriceCents=100"))
        #expect(url.contains("matchLevel=true"), "booleans go out as true and false, never 1 and 0")
        #expect(request.httpBody == nil)
    }

    @Test func aNumberInTheAddressStaysANumber() async throws {
        V1StubProtocol.reset { _ in (200, Data(#"{"items":[],"nextCursor":null,"unread":0}"#.utf8)) }
        _ = try await client().run(.listNotifications, NotificationsInput(limit: 1))
        let request = try #require(V1StubProtocol.requests.first)
        #expect(request.url?.query == "limit=1")
    }

    @Test func aCompleteListIsReadFromItsItems() async throws {
        V1StubProtocol.reset { _ in (200, Data(#"{"items":[]}"#.utf8)) }
        let players: [Player] = try await client().run(.listPlayers, NoInput())
        #expect(players.isEmpty)
    }

    @Test func postSendsBodyWithoutPathQueryAndHeaderFields() async throws {
        V1StubProtocol.reset { _ in (200, Data(#"{"summary":"ok","message":null}"#.utf8)) }
        _ = try await client().run(.cancelBooking, CancelBookingInput(bookingId: "b1", token: "link1", allInSeries: true))
        let request = try #require(V1StubProtocol.requests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.absoluteString == "http://localhost:3100/v1/bookings/b1/cancel")
        #expect(request.value(forHTTPHeaderField: "X-Link-Token") == "link1")
        #expect(request.value(forHTTPHeaderField: "Idempotency-Key") != nil)
        #expect(request.httpBody.map { String(decoding: $0, as: UTF8.self) } == #"{"allInSeries":true}"#)
    }

    @Test func onceUsesTheStoredRequestIdAsTheKey() async throws {
        V1StubProtocol.reset { _ in (200, Data(#"{"order":null,"booking":null,"bookings":[],"checkoutBookingIds":[],"waitlisted":[],"requested":[],"message":null,"checkoutUrl":null,"manageUrl":"https://example.invalid/x"}"#.utf8)) }
        _ = try await client().run(.bookOpenTime, BookTimeInput(slotToken: "t", requestId: "kept-across-restart"))
        let request = try #require(V1StubProtocol.requests.first)
        #expect(request.value(forHTTPHeaderField: "Idempotency-Key") == "kept-across-restart")
        #expect(request.httpBody.map { String(decoding: $0, as: UTF8.self) } == #"{"slotToken":"t"}"#)
    }

    @Test func stillRunningRetriesWithTheSameKey() async throws {
        final class Keys: @unchecked Sendable { var values: [String?] = [] }
        let keys = Keys()
        let lock = NSLock()
        V1StubProtocol.reset { request in
            lock.withLock { keys.values.append(request.value(forHTTPHeaderField: "Idempotency-Key")) }
            if lock.withLock({ keys.values.count }) == 1 {
                return (409, Data(#"{"error":{"code":"conflict","message":"working","details":{"reason":"still_running","retryAfterSeconds":0}}}"#.utf8))
            }
            return (200, Data(#"{"summary":"ok","message":null}"#.utf8))
        }
        _ = try await client().run(.cancelBooking, CancelBookingInput(bookingId: "b1"), idempotencyKey: "same-key")
        #expect(lock.withLock { keys.values } == ["same-key", "same-key"])
    }

    @Test func theKeyBelongsToTheWishNotTheTap() async throws {
        final class Box: @unchecked Sendable { var keys: [String?] = []; let lock = NSLock() }
        let box = Box()
        let api = client()
        V1StubProtocol.reset { request in
            box.lock.withLock { box.keys.append(request.value(forHTTPHeaderField: "Idempotency-Key")) }
            throw URLError(.notConnectedToInternet)
        }
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        V1StubProtocol.reset { request in
            box.lock.withLock { box.keys.append(request.value(forHTTPHeaderField: "Idempotency-Key")) }
            return (200, Data(#"{"summary":"ok","message":null}"#.utf8))
        }
        _ = try await api.run(.cancelBooking, input) as BookingCancelled
        let first = try #require(box.lock.withLock { box.keys.first })
        #expect(box.keys.count == 2 && box.keys.allSatisfy { $0 == first }, "lost connection, same input, same key")
        _ = try await api.run(.cancelBooking, CancelBookingInput(bookingId: "b2")) as BookingCancelled
        #expect(box.lock.withLock { box.keys.last } != first, "other input, new key")
    }

    @Test func aRefusalEndsTheWish() async throws {
        final class Box: @unchecked Sendable { var keys: [String?] = []; let lock = NSLock() }
        let box = Box()
        V1StubProtocol.reset { request in
            box.lock.withLock { box.keys.append(request.value(forHTTPHeaderField: "Idempotency-Key")) }
            if box.lock.withLock({ box.keys.count }) == 1 {
                return (422, Data(#"{"error":{"code":"invalid_input","message":"Bad."}}"#.utf8))
            }
            return (200, Data(#"{"summary":"ok","message":null}"#.utf8))
        }
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await client().run(.cancelBooking, input) as BookingCancelled }
        _ = try await client().run(.cancelBooking, input) as BookingCancelled
        #expect(box.keys.count == 2 && box.lock.withLock { box.keys[0] } != box.lock.withLock { box.keys[1] }, "refusal retires the key")
    }

    @Test func keylessOperationsNeverRepeatAfterALostConnection() async throws {
        V1StubProtocol.reset { _ in throw URLError(.notConnectedToInternet) }
        await #expect(throws: APIError.self) { _ = try await client().run(.search, FindSearchInput()) as FindSearchResult }
        #expect(V1StubProtocol.requests.count == 1)
    }

    @Test func outcomeUnknownSurfacesTheMessage() async throws {
        final class Box: @unchecked Sendable { var keys: [String?] = []; let lock = NSLock() }
        let box = Box()
        let api = client()
        V1StubProtocol.reset { request in
            box.lock.withLock { box.keys.append(request.value(forHTTPHeaderField: "Idempotency-Key")) }
            return (409, Data(#"{"error":{"code":"conflict","message":"Unsure.","details":{"reason":"outcome_unknown"}}}"#.utf8))
        }
        let input = CancelBookingInput(bookingId: "b1")
        do {
            _ = try await api.run(.cancelBooking, input) as BookingCancelled
            Issue.record("expected a throw")
        } catch {
            #expect(error.code == "conflict" && error.message == "Unsure." && error.status == 409)
        }
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        let first = try #require(box.lock.withLock { box.keys.first })
        #expect(box.keys.count == 1 && first != nil, "no asker, unsure re-tap sends nothing and throws again")
    }

    @Test func invalidInputKeepsTheFieldList() async {
        V1StubProtocol.reset { _ in (422, Data(#"{"error":{"code":"invalid_input","message":"Bad.","details":{"fields":[{"path":"phone","message":"required"}]}}}"#.utf8)) }
        do {
            _ = try await client().runOnce(.sendCode, AuthIntentSendInput(phone: "", intent: "signIn"))
            Issue.record("expected a throw")
        } catch {
            #expect(error.code == "invalid_input" && error.status == 422)
            #expect(error.details == .object(["fields": .array([.object(["path": .string("phone"), "message": .string("required")])])]))
        }
    }

    @Test func emptyBodyDecodesAsIgnored() async throws {
        V1StubProtocol.reset { _ in (204, Data()) }
        let _: Ignored = try await client().run(.clearAssistantTest, NoInput())
    }

    @Test func allPagesFollowTheCursor() async throws {
        V1StubProtocol.reset { request in
            let url = request.url?.absoluteString ?? ""
            if url.contains("cursor=next1") { return (200, Data(#"{"items":[{"providerId":"p2","slug":"s2","name":"n2","roleLabel":"Coach"}],"nextCursor":null}"#.utf8)) }
            return (200, Data(#"{"items":[{"providerId":"p1","slug":"s1","name":"n1","roleLabel":"Coach"}],"nextCursor":"next1"}"#.utf8))
        }
        let coaches: [FindPersonCard] = try await client().allPages(.listCoaches, NoInput())
        #expect(coaches.map(\.providerId) == ["p1", "p2"])
    }

    @Test func actionRequestSendsExactlyThat() async throws {
        V1StubProtocol.reset { _ in (200, Data(#"{"summary":"ok","message":null}"#.utf8)) }
        let answer: BookingCancelled = try await client().runAction("POST", "/v1/bookings/b1/cancel", .object(["allInSeries": .bool(true)]))
        #expect(answer.summary == "ok")
        let request = try #require(V1StubProtocol.requests.first)
        #expect(request.httpMethod == "POST" && request.url?.absoluteString == "http://localhost:3100/v1/bookings/b1/cancel")
        #expect(request.httpBody.map { String(decoding: $0, as: UTF8.self) } == #"{"allInSeries":true}"#)
    }

    @Test func actionsCarryAWishKeyExceptGet() async throws {
        final class Box: @unchecked Sendable { var keys: [String?] = []; let lock = NSLock() }
        let box = Box()
        let api = client()
        V1StubProtocol.reset { request in
            box.lock.withLock { box.keys.append(request.value(forHTTPHeaderField: "Idempotency-Key")) }
            if box.lock.withLock({ box.keys.count }) == 1 { throw URLError(.notConnectedToInternet) }
            return (200, Data(#"{"summary":"ok","message":null}"#.utf8))
        }
        let body = JSONValue.object(["allInSeries": .bool(true)])
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/bookings/b1/cancel", body) as BookingCancelled }
        _ = try await api.runAction("POST", "/v1/bookings/b1/cancel", body) as BookingCancelled
        let first = try #require(box.lock.withLock { box.keys.first })
        #expect(box.keys.count == 2 && box.keys.allSatisfy { $0 != nil && $0 == first }, "lost connection, same button, same key")
        _ = try await api.runAction("GET", "/v1/bookings/b1", nil) as BookingCancelled
        let last: String? = box.lock.withLock { box.keys.last ?? nil }
        #expect(last == nil, "reads send no key")
    }

    @Test func pathFieldsEscapeSlashes() async throws {
        V1StubProtocol.reset { _ in (200, Data(#"{"summary":"ok","message":null}"#.utf8)) }
        _ = try await client().run(.cancelBooking, CancelBookingInput(bookingId: "a/b"))
        let request = try #require(V1StubProtocol.requests.first)
        #expect(request.url?.absoluteString == "http://localhost:3100/v1/bookings/a%2Fb/cancel")
    }
}
