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
        await #expect(throws: APIError(code: "unavailable", message: "Something went wrong.", status: 500, person: 1)) { _ = try await api.runPrivate(.connectByQr, code, stillCurrent: sameViewer) }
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

    @Test func aChatThatArrivesForSomebodyElseIsNeitherShownNorMarkedRead() async throws {
        let window = Self.window(3)
        StubProtocol.reset { request in request.httpMethod == "GET" ? (200, window) : (204, Data()) }
        await #expect(throws: APIError.superseded) { _ = try await phoneWithSomebodyElseAfterTheFirstRequest().readConversation(threadId: "cnv_1") }
        try await Task.sleep(for: .milliseconds(300))
        #expect(StubProtocol.requests.map(\.httpMethod) == ["GET"])
    }

    @Test func aRemovedCertificationIsNamedInTheAddress() async throws {
        StubProtocol.reset { _ in (204, Data()) }
        _ = try await client().run(.removeCertification, CertificationIdInput(certificationId: "cer_1"))
        #expect(StubProtocol.requests.map { $0.url?.path() } == ["/v1/coach/certifications/cer_1"])
        #expect(StubProtocol.requests.first?.httpMethod == "DELETE")
    }

    enum Moment: CaseIterable, Sendable { case never, whileTheTokenIsRead, beforeTheRefusal, whileRefreshing }

    final class SignedIn: @unchecked Sendable {
        private let lock = NSLock()
        private var person = 1
        private var renewals = 0
        private var questions = 0
        var number: Int { lock.withLock { person } }
        var renewed: Int { lock.withLock { renewals } }
        var asked: Int { lock.withLock { questions } }
        func answerYes() -> Bool { lock.withLock { questions += 1 }; return true }
        func somebodyElse() { lock.withLock { person += 1 } }
        func renew() { lock.withLock { renewals += 1 } }
    }

    private func phone(_ signedIn: SignedIn, switching moment: Moment) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: {
            if moment == .whileTheTokenIsRead { signedIn.somebodyElse() }
            return "first"
        }, refresh: { () async throws(APIError) in
            signedIn.renew()
            if moment == .whileRefreshing { signedIn.somebodyElse() }
            return "second"
        }, askAgain: { _ in signedIn.answerYes() }, signIn: { signedIn.number })
    }

    private func expireTheFirstToken(_ signedIn: SignedIn, switching moment: Moment, then answer: Data) {
        StubProtocol.reset { request in
            if moment == .beforeTheRefusal { signedIn.somebodyElse() }
            guard request.value(forHTTPHeaderField: "Authorization") == "Bearer second" else { return (401, Data(#"{"error":{"code":"unauthorized","message":"Please sign in."}}"#.utf8)) }
            return (200, answer)
        }
    }

    private func expectOnePerson(_ signedIn: SignedIn, switching moment: Moment, keys: Int, _ call: () async throws(APIError) -> Void) async {
        var failure: APIError?
        do throws(APIError) { try await call() } catch { failure = error }
        #expect(failure == (moment == .never ? nil : .superseded), "\(moment)")
        let sent = StubProtocol.requests.map { $0.value(forHTTPHeaderField: "Authorization") ?? "" }
        #expect(sent == (moment == .never ? ["Bearer first", "Bearer second"] : moment == .whileTheTokenIsRead ? [] : ["Bearer first"]), "\(moment)")
        #expect(signedIn.renewed == (moment == .never || moment == .whileRefreshing ? 1 : 0), "\(moment)")
        #expect(Set(StubProtocol.requests.compactMap { $0.value(forHTTPHeaderField: "Idempotency-Key") }).count == (sent.isEmpty ? 0 : keys), "\(moment)")
    }

    @Test(arguments: Moment.allCases) func aWriteIsNeverRepeatedForSomebodyElse(moment: Moment) async {
        let signedIn = SignedIn()
        expireTheFirstToken(signedIn, switching: moment, then: Data(#"{"summary":"ok","message":null}"#.utf8))
        let api = phone(signedIn, switching: moment)
        await expectOnePerson(signedIn, switching: moment, keys: 1) { () async throws(APIError) in
            _ = try await api.run(.cancelBooking, CancelBookingInput(bookingId: "bkg_1"))
        }
    }

    @Test(arguments: Moment.allCases) func anActionIsNeverRepeatedForSomebodyElse(moment: Moment) async {
        let signedIn = SignedIn()
        expireTheFirstToken(signedIn, switching: moment, then: Data(#"{"ok":true}"#.utf8))
        let api = phone(signedIn, switching: moment)
        await expectOnePerson(signedIn, switching: moment, keys: 1) { () async throws(APIError) in
            _ = try await api.runAction("POST", "/v1/bookings/bkg_1/cancel", .object(["allInSeries": .bool(false)]), as: JSONValue.self)
        }
    }

    @Test(arguments: Moment.allCases) func aListIsNeverReadForSomebodyElse(moment: Moment) async {
        let signedIn = SignedIn()
        expireTheFirstToken(signedIn, switching: moment, then: Data(#"{"items":[],"nextCursor":null}"#.utf8))
        let api = phone(signedIn, switching: moment)
        await expectOnePerson(signedIn, switching: moment, keys: 0) { () async throws(APIError) in
            let _: [FindPersonCard] = try await api.allPages(.listCoaches, NoInput())
        }
    }

    @Test func aListIsNotContinuedForSomebodyElse() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"items":[],"nextCursor":"next1"}"#.utf8)) }
        await #expect(throws: APIError.superseded) { let _: [FindPersonCard] = try await phoneWithSomebodyElseAfterTheFirstRequest().allPages(.listCoaches, NoInput()) }
        #expect(StubProtocol.requests.count == 1)
    }

    @Test func anUnclearActionIsOnlyAskedOfThePersonWhoDidIt() async throws {
        StubProtocol.reset { _ in (500, Self.unclear) }
        let person = Person()
        let api = phone(person)
        for (user, asked) in [("usr_1", 0), ("usr_1", 1), ("usr_2", 1), ("usr_1", 2)] {
            await person.next()
            api.keepWishes(of: user, signIn: await person.number)
            do { _ = try await api.run(.cancelBooking, CancelBookingInput(bookingId: "bkg_1")); Issue.record("expected an unclear answer") } catch { #expect(error.reason == "outcome_unknown") }
            #expect(await person.asked == asked, "\(user)")
        }
        #expect(Set(StubProtocol.requests.compactMap { $0.value(forHTTPHeaderField: "Idempotency-Key") }).count == 4)
    }

    enum Late: CaseIterable, Sendable { case saved, refused, unclear, lost, limited }
    enum Way: CaseIterable, Sendable {
        case call, callAfterARefresh, action, actionAfterARefresh
        var refreshes: Bool { self == .callAfterARefresh || self == .actionAfterARefresh }
        var isAction: Bool { self == .action || self == .actionAfterARefresh }
    }

    private static let saved = Data(#"{"summary":"ok","message":null}"#.utf8)
    private static let signInAgain = Data(#"{"error":{"code":"unauthorized","message":"Please sign in."}}"#.utf8)
    private static let slowDown = Data(#"{"error":{"code":"rate_limited","message":"Slow down."}}"#.utf8)

    @Test(arguments: Late.allCases, Way.allCases) func aLateAnswerReachesNobodyElseAndIsKeptForItsOwner(late: Late, way: Way) async throws {
        let signedIn = SignedIn()
        let api = phone(signedIn, switching: .never)
        let last = way.refreshes ? 2 : 1
        api.keepWishes(of: "usr_1", signIn: 1)
        StubProtocol.reset { _ in
            let turn = StubProtocol.requests.count
            if turn < last { return (401, Self.signInAgain) }
            guard turn == last else { return (200, Self.saved) }
            signedIn.somebodyElse()
            api.keepWishes(of: "usr_2", signIn: signedIn.number)
            switch late {
            case .saved: return (200, Self.saved)
            case .refused: return (401, Self.signInAgain)
            case .unclear: return (500, Self.unclear)
            case .lost: throw URLError(.networkConnectionLost)
            case .limited: return (429, Self.slowDown)
            }
        }
        func press() async throws(APIError) {
            if way.isAction {
                _ = try await api.runAction("POST", "/v1/bookings/bkg_1/cancel", .object(["allInSeries": .bool(false)]), as: JSONValue.self)
            } else {
                _ = try await api.run(.cancelBooking, CancelBookingInput(bookingId: "bkg_1"))
            }
        }
        await #expect(throws: APIError.superseded) { try await press() }
        #expect(StubProtocol.requests.count == last && signedIn.renewed == last - 1)

        try await press()
        #expect(signedIn.asked == 0, "the next person is not asked about it")

        signedIn.somebodyElse()
        api.keepWishes(of: "usr_1", signIn: signedIn.number)
        try await press()
        #expect(signedIn.asked == (late == .unclear ? 1 : 0), "its owner is")

        let keys = StubProtocol.requests.map { $0.value(forHTTPHeaderField: "Idempotency-Key") ?? "" }
        #expect(keys.count == last + 2 && Set(keys.prefix(last)).count == 1 && !keys.contains(""))
        #expect(keys[last] != keys[0], "the next person has a key of their own")
        #expect((keys[last + 1] == keys[0]) == [.refused, .lost, .limited].contains(late), "a retry keeps the key, a new wish does not")
    }

    @Test func aListThatArrivesForSomebodyElseIsNotShown() async throws {
        let signedIn = SignedIn()
        StubProtocol.reset { _ in
            signedIn.somebodyElse()
            return (200, Data(#"{"items":[],"nextCursor":null}"#.utf8))
        }
        await #expect(throws: APIError.superseded) { let _: [FindPersonCard] = try await phone(signedIn, switching: .never).allPages(.listCoaches, NoInput()) }
        #expect(StubProtocol.requests.count == 1)
    }

    @Test func aLateAnswerOnlySettlesItsOwnKey() {
        let mine = Wishes()
        let first = mine.key("cancel")
        mine.forget("cancel", key: first)
        let second = mine.key("cancel")
        mine.forget("cancel", key: first)
        mine.markUnsure("cancel", key: first, error: .superseded)
        #expect(first != second && mine.key("cancel") == second && mine.unsureError("cancel") == nil)
        mine.markUnsure("cancel", key: second, error: .superseded)
        #expect(mine.unsureError("cancel") != nil)
        let third = mine.renew("cancel")
        mine.forget("cancel", key: second)
        #expect(mine.key("cancel") == third && mine.unsureError("cancel") == nil && mine.count == 1)
        mine.forget("cancel", key: third)
        #expect(mine.count == 0)
    }
}
