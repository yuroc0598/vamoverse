#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Foundation
import Testing
@testable import VamoKit

final class V1RobustStubProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: (@Sendable (URLRequest) throws -> (Int, Data))?
    nonisolated(unsafe) static var requests: [URLRequest] = []
    private static let lock = NSLock()

    static func reset(_ handler: @escaping @Sendable (URLRequest) throws -> (Int, Data)) {
        lock.withLock { self.handler = handler; requests = [] }
    }

    static func takeRequests() -> [URLRequest] { lock.withLock { requests } }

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
struct V1RobustnessTests {
    func client() -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [V1RobustStubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { "tok_123" })
    }

    final class RefreshBox: @unchecked Sendable {
        var current: String?
        let next: String?
        var calls = 0
        let lock = NSLock()
        init(current: String?, next: String?) { self.current = current; self.next = next }
        func get() -> String? { lock.withLock { current } }
        func refresh() -> String? {
            lock.withLock {
                calls += 1
                current = next
                return next
            }
        }
    }

    func refreshingClient(_ box: RefreshBox) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [V1RobustStubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                         token: { box.get() }, refresh: { box.refresh() })
    }

    func authorizations() -> [String?] {
        V1RobustStubProtocol.takeRequests().map { $0.value(forHTTPHeaderField: "Authorization") }
    }

    func keys() -> [String?] {
        V1RobustStubProtocol.takeRequests().map { $0.value(forHTTPHeaderField: "Idempotency-Key") }
    }

    static func failure(_ code: String, _ reason: String?, _ status: Int) -> (Int, Data) {
        var details = ""
        if let reason { details = #","details":{"reason":"\#(reason)","retryAfterSeconds":0}"# }
        return (status, Data(#"{"error":{"code":"\#(code)","message":"Busy"\#(details)}}"#.utf8))
    }

    static func unsureFailure() -> (Int, Data) {
        (409, Data(#"{"error":{"code":"conflict","message":"\#(unsureMessage)","details":{"reason":"outcome_unknown"}}}"#.utf8))
    }

    @Test func envelopeProbe() throws {
        let bytes = Data(#"{"seconds":5,"reason":"x"}"#.utf8)
        let plain = try JSONDecoder().decode(JSONValue.self, from: bytes)
        #expect(plain == .object(["seconds": .number(5), "reason": .string("x")]), "plain decoder")
        let custom = try VamoJSON.decoder().decode(JSONValue.self, from: bytes)
        #expect(custom == plain, "VamoJSON decoder")
        let body = Data(#"{"error":{"code":"conflict","message":"Busy","details":{"reason":"still_running"}}}"#.utf8)
        let env = try VamoJSON.decoder().decode(APIClient.ErrorBody.self, from: body)
        #expect(env.error.code == "conflict" && env.error.details?["reason"] == .string("still_running"), "envelope")
    }

    @Test func stubDeliversStatusAndBody() async throws {
        V1RobustStubProtocol.reset { _ in (409, Data(#"{"error":{"code":"conflict"}}"#.utf8)) }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [V1RobustStubProtocol.self]
        let session = URLSession(configuration: config)
        let (data, response) = try await session.data(from: URL(string: "http://localhost:3100/v1/x")!)
        #expect((response as? HTTPURLResponse)?.statusCode == 409)
        #expect(String(decoding: data, as: UTF8.self) == #"{"error":{"code":"conflict"}}"#)
    }

    @Test func lostConnectionKeepsTheWishKeyForTheRetry() async throws {
        V1RobustStubProtocol.reset { _ in
            if V1RobustStubProtocol.takeRequests().count == 1 { throw URLError(.notConnectedToInternet) }
            return (200, Data(#"{"ok":true}"#.utf8))
        }
        let body = JSONValue.object(["id": .string("1")])
        let api = client()
        do { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self); Issue.record("expected a throw") } catch { #expect((error as? APIError)?.code == "network") }
        let done: JSONValue = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self)
        #expect(done == .object(["ok": .bool(true)]))
        #expect(V1RobustStubProtocol.takeRequests().count == 2)
        #expect(keys()[0] != nil && keys()[0] == keys()[1])
    }

    @Test func aFinishedWishNeverSharesItsKey() async throws {
        V1RobustStubProtocol.reset { _ in (200, Data(#"{"ok":true}"#.utf8)) }
        let api = client()
        _ = try await api.runAction("POST", "/v1/things/1/do", .object(["id": .string("1")]), as: JSONValue.self)
        _ = try await api.runAction("POST", "/v1/things/1/do", .object(["id": .string("1")]), as: JSONValue.self)
        _ = try await api.runAction("POST", "/v1/things/1/do", .object(["id": .string("2")]), as: JSONValue.self)
        #expect(V1RobustStubProtocol.takeRequests().count == 3)
        #expect(Set(keys().compactMap { $0 }).count == 3)
    }

    @Test func getsSendNoKey() async throws {
        V1RobustStubProtocol.reset { _ in (200, Data(#"{"ok":true}"#.utf8)) }
        _ = try await client().runAction("GET", "/v1/things/1", nil, as: JSONValue.self)
        #expect(keys() == [nil])
    }

    @Test func stillRunningKeepsTheKeyOverTwoActionTaps() async throws {
        V1RobustStubProtocol.reset { _ in Self.failure("conflict", "still_running", 409) }
        let api = client()
        let body = JSONValue.object(["id": .string("1")])
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        #expect(V1RobustStubProtocol.takeRequests().count == 2)
        #expect(keys()[0] != nil && Set(keys().compactMap { $0 }).count == 1)
    }

    @Test func unsureWithoutAnAskerSendsNothingTwice() async throws {
        V1RobustStubProtocol.reset { _ in Self.failure("conflict", "outcome_unknown", 409) }
        let api = client()
        let body = JSONValue.object(["id": .string("1")])
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        var second: APIError?
        do { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self); Issue.record("expected a throw") } catch let error as APIError { second = error }
        #expect(second?.reason == "outcome_unknown")
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
    }

    @Test func stillRunningKeepsTheKeyOverTwoRunTaps() async throws {
        V1RobustStubProtocol.reset { _ in Self.failure("conflict", "still_running", 409) }
        let api = client()
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        #expect(keys()[0] != nil && Set(keys().compactMap { $0 }).count == 1)
    }

    @Test func unsureRunWithoutAnAskerSendsNothingTwice() async throws {
        V1RobustStubProtocol.reset { _ in Self.failure("conflict", "outcome_unknown", 409) }
        let api = client()
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        var second: APIError?
        do { _ = try await api.run(.cancelBooking, input) as BookingCancelled; Issue.record("expected a throw") } catch let error as APIError { second = error }
        #expect(second?.reason == "outcome_unknown")
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
    }

    @Test func givenKeyAfterUnsureSendsANewKeyOnSendAgain() async throws {
        V1RobustStubProtocol.reset { _ in
            V1RobustStubProtocol.takeRequests().count == 1 ? Self.unsureFailure() : (200, Data(#"{"summary":"ok","message":null}"#.utf8))
        }
        let box = AskBox(answers: [true])
        let api = askingClient(box)
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input, idempotencyKey: "screen-1") as BookingCancelled }
        _ = try await api.run(.cancelBooking, input, idempotencyKey: "screen-1") as BookingCancelled
        #expect(keys() == ["screen-1", keys()[1]])
        #expect(keys()[1] != nil && keys()[1] != "screen-1")
        _ = try await api.run(.cancelBooking, input, idempotencyKey: "screen-1") as BookingCancelled
        #expect(V1RobustStubProtocol.takeRequests().count == 3)
        #expect(box.lock.withLock { box.messages }.count == 1)
    }

    @Test func aRefusedActionIsSentOnceAndNeverRefreshes() async throws {
        V1RobustStubProtocol.reset { _ in Self.failure("conflict", "still_running", 409) }
        let box = RefreshBox(current: "tok_123", next: "fresh")
        await #expect(throws: APIError.self) {
            _ = try await refreshingClient(box).runAction("POST", "/v1/things/1/do", .object(["id": .string("1")]), as: JSONValue.self)
        }
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
        #expect(box.lock.withLock { box.calls } == 0)
    }

    @Test func anUnauthorizedActionRefreshesOnceReusesTheKeyThenGivesUp() async throws {
        V1RobustStubProtocol.reset { _ in (401, Data(#"{"error":{"code":"unauthorized","message":"Please sign in."}}"#.utf8)) }
        let box = RefreshBox(current: "expired", next: "fresh")
        await #expect(throws: APIError(code: "unauthorized", message: "Please sign in.", status: 401)) {
            _ = try await refreshingClient(box).runAction("POST", "/v1/things/1/do", .object(["id": .string("1")]), as: JSONValue.self)
        }
        #expect(box.lock.withLock { box.calls } == 1)
        #expect(V1RobustStubProtocol.takeRequests().count == 2)
        #expect(keys()[0] != nil && keys()[0] == keys()[1])
        #expect(authorizations() == ["Bearer expired", "Bearer fresh"])
    }

    @Test func rateLimitIsSurfacedOnceWithItsStatus() async throws {
        V1RobustStubProtocol.reset { _ in Self.failure("rate_limited", nil, 429) }
        await #expect(throws: APIError(code: "rate_limited", message: "Busy", status: 429)) {
            _ = try await client().runAction("POST", "/v1/things/1/do", .object([:]), as: JSONValue.self)
        }
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
    }

    @Test func validationKeepsEveryField() async throws {
        V1RobustStubProtocol.reset { _ in (422, Data(#"{"error":{"code":"validation","message":"name: too short","details":{"field":"name","reason":"too_short"}}}"#.utf8)) }
        await #expect(throws: APIError.self) {
            _ = try await client().runAction("POST", "/v1/things/1/do", .object([:]), as: JSONValue.self)
        }
        do {
            _ = try await client().runAction("POST", "/v1/things/1/do", .object([:]), as: JSONValue.self)
        } catch let error as APIError {
            #expect(error.status == 422 && error.detail("field") == "name" && error.detail("reason") == "too_short")
        }
    }

    @Test func anUnknownAnswerReadsAsAPlainFailure() async throws {
        V1RobustStubProtocol.reset { _ in (200, Data(#"[1,2"#.utf8)) }
        do {
            _ = try await client().runAction("GET", "/v1/things/1", nil, as: JSONValue.self)
            Issue.record("expected a throw")
        } catch let error as APIError {
            #expect(error.code == "decoding" && error.message == APIError.fallbackMessage)
        }
    }

    final class AskBox: @unchecked Sendable {
        let lock = NSLock()
        var messages: [String] = []
        var answers: [Bool]
        init(answers: [Bool]) { self.answers = answers }
        func ask(_ message: String) async -> Bool {
            lock.withLock { messages.append(message); return answers.isEmpty ? false : answers.removeFirst() }
        }
    }

    func askingClient(_ box: AskBox) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [V1RobustStubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                         token: { "tok_123" }, askAgain: { await box.ask($0) })
    }

    static let unsureMessage = "We can't tell if this went through. Check before you try again."

    static func unsureStub() -> (@Sendable (URLRequest) throws -> (Int, Data)) {
        { _ in (409, Data(#"{"error":{"code":"conflict","message":"\#(unsureMessage)","details":{"reason":"outcome_unknown"}}}"#.utf8)) }
    }

    static func unsureServerStub() -> (@Sendable (URLRequest) throws -> (Int, Data)) {
        { _ in (500, Data(#"{"error":{"code":"internal","message":"\#(unsureMessage)","details":{"reason":"outcome_unknown"}}}"#.utf8)) }
    }

    @Test func unsureOnFiveHundredAsks() async throws {
        V1RobustStubProtocol.reset(Self.unsureServerStub())
        let box = AskBox(answers: [false, true])
        let api = askingClient(box)
        let input = CancelBookingInput(bookingId: "b1")
        var first: APIError?
        do { _ = try await api.run(.cancelBooking, input) as BookingCancelled; Issue.record("expected a throw") } catch let error as APIError { first = error }
        #expect(first?.status == 500 && first?.reason == "outcome_unknown")
        #expect(first?.message == Self.unsureMessage)
        var second: APIError?
        do { _ = try await api.run(.cancelBooking, input) as BookingCancelled; Issue.record("expected a throw") } catch let error as APIError { second = error }
        #expect(first == second)
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        #expect(V1RobustStubProtocol.takeRequests().count == 2)
        #expect(Set(keys().compactMap { $0 }).count == 2)
    }

    @Test func unsureActionOnFiveHundredAsks() async throws {
        V1RobustStubProtocol.reset(Self.unsureServerStub())
        let box = AskBox(answers: [false])
        let api = askingClient(box)
        let body = JSONValue.object(["id": .string("1")])
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        var second: APIError?
        do { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self); Issue.record("expected a throw") } catch let error as APIError { second = error }
        #expect(second?.status == 500 && second?.message == Self.unsureMessage)
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
    }

    @Test func givenKeyOnFiveHundredSendsANewKeyOnSendAgain() async throws {
        V1RobustStubProtocol.reset(Self.unsureServerStub())
        let box = AskBox(answers: [true])
        let api = askingClient(box)
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input, idempotencyKey: "screen-1") as BookingCancelled }
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input, idempotencyKey: "screen-1") as BookingCancelled }
        #expect(keys() == ["screen-1", keys()[1]])
        #expect(keys()[1] != nil && keys()[1] != "screen-1")
    }

    @Test func serverErrorsKeepTheKey() async throws {
        for status in [500, 502] {
            V1RobustStubProtocol.reset { _ in (status, Data(#"{"error":{"code":"internal","message":"Busy"}}"#.utf8)) }
            let api = client()
            let input = CancelBookingInput(bookingId: "b\(status)")
            await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
            await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
            #expect(Set(keys().compactMap { $0 }).count == 1, "status \(status)")
        }
    }

    @Test func unreadableAnswerKeepsTheKey() async throws {
        V1RobustStubProtocol.reset { _ in (200, Data(#"[1,2"#.utf8)) }
        let api = client()
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        #expect(Set(keys().compactMap { $0 }).count == 1)
    }

    @Test func unsureWishAsksBeforeTheSecondPress() async throws {
        V1RobustStubProtocol.reset(Self.unsureStub())
        let box = AskBox(answers: [false])
        let api = askingClient(box)
        let input = CancelBookingInput(bookingId: "b1")
        var first: APIError?
        do { _ = try await api.run(.cancelBooking, input) as BookingCancelled; Issue.record("expected a throw") } catch let error as APIError { first = error }
        var second: APIError?
        do { _ = try await api.run(.cancelBooking, input) as BookingCancelled; Issue.record("expected a throw") } catch let error as APIError { second = error }
        #expect(first?.reason == "outcome_unknown")
        #expect(first == second)
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
        #expect(box.lock.withLock { box.messages } == [Self.unsureMessage])
    }

    @Test func sendAgainUsesANewKey() async throws {
        V1RobustStubProtocol.reset(Self.unsureStub())
        let box = AskBox(answers: [true])
        let api = askingClient(box)
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        #expect(V1RobustStubProtocol.takeRequests().count == 2)
        #expect(Set(keys().compactMap { $0 }).count == 2)
        #expect(box.lock.withLock { box.messages } == [Self.unsureMessage])
    }

    @Test func unsureActionAsksBeforeTheSecondPress() async throws {
        V1RobustStubProtocol.reset(Self.unsureStub())
        let box = AskBox(answers: [false, true])
        let api = askingClient(box)
        let body = JSONValue.object(["id": .string("1")])
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
        await #expect(throws: APIError.self) { _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        #expect(V1RobustStubProtocol.takeRequests().count == 2)
        #expect(Set(keys().compactMap { $0 }).count == 2)
        #expect(box.lock.withLock { box.messages } == [Self.unsureMessage, Self.unsureMessage])
    }

    @Test func refusalsKeepTheKey() async throws {
        for status in [400, 401, 403, 404, 409, 422, 429] {
            V1RobustStubProtocol.reset { _ in (status, Data(#"{"error":{"code":"refused","message":"No"}}"#.utf8)) }
            let api = client()
            let input = CancelBookingInput(bookingId: "s\(status)")
            await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
            await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
            #expect(Set(keys().compactMap { $0 }).count == 1, "status \(status)")
        }
        V1RobustStubProtocol.reset { _ in (200, Data(#"{"summary":"ok","message":null}"#.utf8)) }
        let api = client()
        _ = try await api.run(.cancelBooking, CancelBookingInput(bookingId: "ok")) as BookingCancelled
        _ = try await api.run(.cancelBooking, CancelBookingInput(bookingId: "ok")) as BookingCancelled
        #expect(Set(keys().compactMap { $0 }).count == 2)
    }

    @Test func unclearThenRefusedThenSuccessKeepsOneKey() async throws {
        V1RobustStubProtocol.reset { _ in
            if V1RobustStubProtocol.takeRequests().count == 1 { throw URLError(.notConnectedToInternet) }
            if V1RobustStubProtocol.takeRequests().count == 2 { return (429, Data(#"{"error":{"code":"rate_limited","message":"Slow"}}"#.utf8)) }
            return (201, Data(#"{"summary":"ok","message":null}"#.utf8))
        }
        let api = client()
        let input = CancelBookingInput(bookingId: "b1")
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        _ = try await api.run(.cancelBooking, input) as BookingCancelled
        #expect(keys().count == 3)
        #expect(Set(keys().compactMap { $0 }).count == 1)
        _ = try await api.run(.cancelBooking, CancelBookingInput(bookingId: "b2")) as BookingCancelled
        #expect(keys().count == 4 && keys()[3] != nil && keys()[3] != keys()[0])
    }

    final class FlagBox: @unchecked Sendable {
        let lock = NSLock()
        var entered = false
        var release = false
    }

    @Test func cancelledSendKeepsTheKey() async throws {
        let gate = FlagBox()
        V1RobustStubProtocol.reset { _ in
            gate.lock.withLock { gate.entered = true }
            while !gate.lock.withLock({ gate.release }) { Thread.sleep(forTimeInterval: 0.01) }
            return (200, Data(#"{"summary":"ok","message":null}"#.utf8))
        }
        let api = client()
        let input = CancelBookingInput(bookingId: "b1")
        let first = Task { try await api.run(.cancelBooking, input) as BookingCancelled }
        var spins = 0
        while !gate.lock.withLock({ gate.entered }) && spins < 2000 { try await Task.sleep(nanoseconds: 1_000_000); spins += 1 }
        #expect(spins < 2000)
        first.cancel()
        do { _ = try await first.value; Issue.record("expected a throw") } catch let error as APIError { #expect(error.isSuperseded) }
        gate.lock.withLock { gate.release = true }
        _ = try await api.run(.cancelBooking, input) as BookingCancelled
        #expect(keys().count == 2 && keys()[0] != nil && keys()[0] == keys()[1])
    }

    @Test func cancelledActionKeepsTheKey() async throws {
        let gate = FlagBox()
        V1RobustStubProtocol.reset { _ in
            gate.lock.withLock { gate.entered = true }
            while !gate.lock.withLock({ gate.release }) { Thread.sleep(forTimeInterval: 0.01) }
            return (200, Data(#"{"ok":true}"#.utf8))
        }
        let api = client()
        let body = JSONValue.object(["id": .string("1")])
        let first = Task { try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self) }
        var spins = 0
        while !gate.lock.withLock({ gate.entered }) && spins < 2000 { try await Task.sleep(nanoseconds: 1_000_000); spins += 1 }
        #expect(spins < 2000)
        first.cancel()
        do { _ = try await first.value; Issue.record("expected a throw") } catch let error as APIError { #expect(error.isSuperseded) }
        gate.lock.withLock { gate.release = true }
        _ = try await api.runAction("POST", "/v1/things/1/do", body, as: JSONValue.self)
        #expect(keys().count == 2 && keys()[0] != nil && keys()[0] == keys()[1])
    }

    @Test func failedSignInLeavesNothingBehind() async throws {
        V1RobustStubProtocol.reset { _ in (401, Data(#"{"error":{"code":"unauthorized","message":"No"}}"#.utf8)) }
        let api = client()
        await #expect(throws: APIError.self) { _ = try await api.run(.signIn, AuthSignInInput(phone: "1", password: "x")) as AuthSignedIn }
        await #expect(throws: APIError.self) { _ = try await api.run(.signIn, AuthSignInInput(phone: "1", password: "x")) as AuthSignedIn }
        #expect(api.wishes.count == 0)
        #expect(keys().allSatisfy { $0 == nil })
    }

    @Test func keyReusedAsksLikeOutcomeUnknown() async throws {
        V1RobustStubProtocol.reset { _ in (409, Data(#"{"error":{"code":"conflict","message":"Key was already used.","details":{"reason":"key_reused"}}}"#.utf8)) }
        let box = AskBox(answers: [false, true])
        let api = askingClient(box)
        let input = CancelBookingInput(bookingId: "b1")
        var first: APIError?
        do { _ = try await api.run(.cancelBooking, input) as BookingCancelled; Issue.record("expected a throw") } catch let error as APIError { first = error }
        #expect(first?.reason == "key_reused")
        var second: APIError?
        do { _ = try await api.run(.cancelBooking, input) as BookingCancelled; Issue.record("expected a throw") } catch let error as APIError { second = error }
        #expect(first == second)
        #expect(V1RobustStubProtocol.takeRequests().count == 1)
        await #expect(throws: APIError.self) { _ = try await api.run(.cancelBooking, input) as BookingCancelled }
        #expect(V1RobustStubProtocol.takeRequests().count == 2)
        #expect(Set(keys().compactMap { $0 }).count == 2)
        #expect(box.lock.withLock { box.messages } == ["Key was already used.", "Key was already used."])
    }
}
