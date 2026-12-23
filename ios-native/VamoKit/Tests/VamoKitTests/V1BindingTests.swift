import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    actor Person {
        private(set) var number = 1
        private(set) var asked = 0
        func next() { number += 1 }
        func ask(leaving: Bool) -> Bool {
            asked += 1
            if leaving { number += 1 }
            return true
        }
    }

    private func phone(_ person: Person, leavingAtTheQuestion: Bool = false, token: @escaping @Sendable () async -> String? = { "tok_123" }) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: token,
                         askAgain: { _ in await person.ask(leaving: leavingAtTheQuestion) }, signIn: { await person.number })
    }

    private func phoneWithSomebodyElseAfterTheFirstRequest() -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { "tok_123" },
                         signIn: { StubProtocol.requests.isEmpty ? 1 : 2 })
    }

    private static let sent = Data(#"{"state":"sent"}"#.utf8)
    private static let unclear = Data(#"{"error":{"code":"internal","message":"We can’t tell if this went through.","details":{"reason":"outcome_unknown"}}}"#.utf8)
    private static let running = Data(#"{"error":{"code":"conflict","message":"Busy","details":{"reason":"still_running","retryAfterSeconds":0}}}"#.utf8)

    private static func window(_ count: Int) -> Data {
        let messages = (1...count).map { #"{"id":"msg_\#($0)","senderName":"Alex","body":"\#($0)","createdAt":"2026-12-01T00:25:00.000Z","mine":false}"# }
        return Data(#"{"thread":{"id":"cnv_1","title":"Alex","kind":"direct"},"messages":[\#(messages.joined(separator: ","))],"nextCursor":"older"}"#.utf8)
    }

    @Test func privateQRDoesNotDispatchWhenTheViewerChangesWhileTheTokenIsRead() async throws {
        StubProtocol.reset { _ in (200, Self.sent) }
        let person = Person()
        let api = phone(person, token: { await person.next(); return "tok_123" })
        let code = try #require(AdultQRCode("abc_Synthetic-QR"))
        await #expect(throws: APIError.superseded) {
            _ = try await api.runPrivate(.connectByQr, code, stillCurrent: { await person.number == 1 })
        }
        #expect(StubProtocol.requests.isEmpty)
    }

    @Test func privateQRIsNotRepeatedWhenTheViewerChangesMeanwhile() async throws {
        StubProtocol.reset { _ in (409, Self.running) }
        let code = try #require(AdultQRCode("abc_Synthetic-QR"))
        await #expect(throws: APIError.superseded) {
            _ = try await client().runPrivate(.connectByQr, code, stillCurrent: { StubProtocol.requests.isEmpty })
        }
        #expect(StubProtocol.requests.count == 1)
    }

    @Test func privateQRIsNotSentAgainWhenTheViewerChangesAtTheQuestion() async throws {
        StubProtocol.reset { _ in (500, Self.unclear) }
        let person = Person()
        let api = phone(person, leavingAtTheQuestion: true)
        let code = try #require(AdultQRCode("abc_Synthetic-QR"))
        let sameViewer: @Sendable () async -> Bool = { await person.number == 1 }
        await #expect(throws: APIError(code: "unavailable", message: "Something went wrong.", status: 500)) { _ = try await api.runPrivate(.connectByQr, code, stillCurrent: sameViewer) }
        await #expect(throws: APIError.superseded) { _ = try await api.runPrivate(.connectByQr, code, stillCurrent: sameViewer) }
        #expect(await person.asked == 1)
        #expect(StubProtocol.requests.count == 1)
    }

    @Test func nothingIsSentAgainWhenSomebodyElseSignsInAtTheQuestion() async throws {
        StubProtocol.reset { _ in (500, Self.unclear) }
        let person = Person()
        let api = phone(person, leavingAtTheQuestion: true)
        let input = CancelBookingInput(bookingId: "bkg_1")
        do { _ = try await api.run(.cancelBooking, input); Issue.record("expected an unclear answer") } catch { #expect(error.reason == "outcome_unknown") }
        await #expect(throws: APIError.superseded) { _ = try await api.run(.cancelBooking, input) }
        let body = JSONValue.object(["allInSeries": .bool(false)])
        do { _ = try await api.runAction("POST", "/v1/bookings/bkg_1/cancel", body, as: JSONValue.self); Issue.record("expected an unclear answer") } catch { #expect(error.reason == "outcome_unknown") }
        await #expect(throws: APIError.superseded) { _ = try await api.runAction("POST", "/v1/bookings/bkg_1/cancel", body, as: JSONValue.self) }
        #expect(await person.asked == 2)
        #expect(StubProtocol.requests.count == 2)
    }

    @Test func aRunningActionIsNotRepeatedForSomebodyElse() async throws {
        StubProtocol.reset { _ in (409, Self.running) }
        await #expect(throws: APIError.superseded) { _ = try await phoneWithSomebodyElseAfterTheFirstRequest().run(.cancelBooking, CancelBookingInput(bookingId: "bkg_1")) }
        #expect(StubProtocol.requests.count == 1)
    }

    @Test func anInvitationIsAnsweredAndHiddenWithADifferentKeyEachTime() async throws {
        StubProtocol.reset { request in request.url?.path().hasSuffix("/accept") == true ? (201, Data(#"{"threadId":"cnv_1"}"#.utf8)) : (204, Data()) }
        let api = client()
        let invitation = ConnectionRequestInput(requestId: "crq_1")
        _ = try await api.run(.acceptConnection, invitation)
        _ = try await api.run(.hideConnectionRequest, invitation)
        _ = try await api.run(.declineConnection, invitation)
        _ = try await api.run(.hideConnectionRequest, invitation)
        let keys = StubProtocol.requests.compactMap { $0.value(forHTTPHeaderField: "Idempotency-Key") }
        #expect(keys.count == 4 && Set(keys).count == 4 && !keys.contains("crq_1"))
        #expect(StubProtocol.requests.map { $0.url?.path() } == ["accept", "hide", "decline", "hide"].map { "/v1/connection-requests/crq_1/\($0)" })
    }

    @Test func aLostAnswerToAnInvitationIsRepeatedWithTheSameKey() async throws {
        StubProtocol.reset { _ in
            if StubProtocol.requests.count == 1 { throw URLError(.networkConnectionLost) }
            return (201, Data(#"{"threadId":"cnv_1"}"#.utf8))
        }
        let api = client()
        let invitation = ConnectionRequestInput(requestId: "crq_1")
        do { _ = try await api.run(.acceptConnection, invitation); Issue.record("expected a network failure") } catch { #expect(error.code == "network") }
        #expect(try await api.run(.acceptConnection, invitation).threadId == "cnv_1")
        let keys = StubProtocol.requests.compactMap { $0.value(forHTTPHeaderField: "Idempotency-Key") }
        #expect(keys.count == 2 && keys[0] == keys[1])
    }

    @Test(arguments: [1, 101, 200]) func aChatIsReadInOneWindowAndMarkedReadUpToItsNewestMessage(count: Int) async throws {
        let window = Self.window(count)
        StubProtocol.reset { request in request.httpMethod == "GET" ? (200, window) : (204, Data()) }
        let read = try await client().readConversation(threadId: "cnv_1")
        #expect(read.messages.map(\.id) == (1...count).map { "msg_\($0)" })
        for _ in 0..<300 where StubProtocol.requests.count < 2 { try await Task.sleep(for: .milliseconds(10)) }
        #expect(StubProtocol.requests.map { $0.url?.absoluteString } == ["http://localhost:3100/v1/threads/cnv_1/messages?limit=200", "http://localhost:3100/v1/threads/cnv_1/read-position"])
        #expect(StubProtocol.requests.last?.httpMethod == "PUT")
        #expect(StubProtocol.requests.last?.httpBody.map { String(decoding: $0, as: UTF8.self) } == #"{"throughMessageId":"msg_\#(count)"}"#)
    }

    @Test func anEmptyChatThatWasMarkedUnreadIsReadOnceItIsOpened() async throws {
        StubProtocol.reset { request in
            request.httpMethod == "GET" ? (200, Data(#"{"thread":{"id":"cnv_1","title":"Alex","kind":"direct"},"messages":[],"nextCursor":null}"#.utf8)) : (200, Data(#"{"unread":0}"#.utf8))
        }
        #expect(try await client().readConversation(threadId: "cnv_1").messages.isEmpty)
        for _ in 0..<300 where StubProtocol.requests.count < 2 { try await Task.sleep(for: .milliseconds(10)) }
        #expect(StubProtocol.requests.last?.httpMethod == "PUT" && StubProtocol.requests.last?.url?.path() == "/v1/threads/cnv_1/unread")
        #expect(StubProtocol.requests.last?.httpBody.map { String(decoding: $0, as: UTF8.self) } == #"{"unread":false}"#)
    }

    @Test func aChatIsNotMarkedReadForSomebodyElse() async throws {
        let window = Self.window(3)
        StubProtocol.reset { request in request.httpMethod == "GET" ? (200, window) : (204, Data()) }
        _ = try await phoneWithSomebodyElseAfterTheFirstRequest().readConversation(threadId: "cnv_1")
        try await Task.sleep(for: .milliseconds(300))
        #expect(StubProtocol.requests.map(\.httpMethod) == ["GET"])
    }

    @Test func aRemovedCertificationIsNamedInTheAddress() async throws {
        StubProtocol.reset { _ in (204, Data()) }
        _ = try await client().run(.removeCertification, CertificationIdInput(certificationId: "cer_1"))
        #expect(StubProtocol.requests.map { $0.url?.path() } == ["/v1/coach/certifications/cer_1"])
        #expect(StubProtocol.requests.first?.httpMethod == "DELETE")
    }
}
