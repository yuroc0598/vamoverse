import Foundation
import Testing
@testable import VamoKit

final class WireStub: URLProtocol, @unchecked Sendable {
    enum Reply: Sendable {
        case recorded(String)
        case status(Int, String)
        case transport
    }

    nonisolated(unsafe) static var handler: (@Sendable (URLRequest) -> Reply)?
    nonisolated(unsafe) static var requests: [URLRequest] = []
    nonisolated(unsafe) static var bodies: [Data] = []
    private static let lock = NSLock()

    static func reset(_ handler: @escaping @Sendable (URLRequest) -> Reply) {
        lock.withLock { self.handler = handler; requests = []; bodies = [] }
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
        Self.lock.withLock { Self.requests.append(request); Self.bodies.append(request.httpBody ?? Data()) }
        guard let reply = Self.handler?(request) else { return }
        switch reply {
        case .transport:
            client?.urlProtocol(self, didFailWithError: URLError(.timedOut))
        case .recorded(let name):
            let recorded = AuthWireFixtures.get(name)
            send(status: recorded.status, body: recorded.body)
        case .status(let status, let body):
            send(status: status, body: body)
        }
    }

    private func send(status: Int, body: String) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

actor WireTokens {
    private(set) var refreshes = 0
    let current: String?
    init(current: String?) { self.current = current }
    func get() -> String? { current }
    func refresh() -> String? { refreshes += 1; return "rotated" }
}

@Suite(.serialized) struct AuthWireBehaviorTests {
    private static let now = Date(timeIntervalSince1970: 1_796_598_000)

    private func client(_ tokens: WireTokens = WireTokens(current: nil)) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [WireStub.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration),
                         token: { await tokens.get() }, refresh: { () async throws(APIError) in await tokens.refresh() })
    }

    private func always(_ reply: WireStub.Reply) { WireStub.reset { _ in reply } }

    private func body(_ index: Int = 0) -> [String: String] {
        let data = WireStub.bodies[index]
        return ((try? JSONSerialization.jsonObject(with: data)) as? [String: String]) ?? [:]
    }

    private func sendError(_ name: String, intent: SignInFlow.Intent = .signUp) async -> APIError? {
        always(.recorded(name))
        do throws(APIError) { _ = try await CodeFlowGateway.send(client(), phone: "(415) 555-0142", intent: intent); return nil } catch { return error }
    }

    private func verifyError(_ name: String, intent: SignInFlow.Intent = .code) async -> APIError? {
        always(.recorded(name))
        do throws(APIError) { _ = try await CodeFlowGateway.verify(client(), phone: "+14155550142", code: "123456", intent: intent); return nil } catch { return error }
    }

    private func verified(_ name: String, intent: SignInFlow.Intent) async throws -> SignInFlow.Verified {
        always(.recorded(name))
        return try await CodeFlowGateway.verify(client(), phone: "+14155550142", code: "123456", intent: intent)
    }

    @Test func aRecordedSendAnswerDecodesAndTheRequestCarriesExactlyThePhoneAndTheIntent() async throws {
        always(.recorded("send_ok"))
        let sent = try await CodeFlowGateway.send(client(), phone: "(415) 555-0142", intent: .signUp)
        #expect(sent.phone == "+14155550142" && sent.phoneText == "(415) 555-0142" && sent.attemptsLeft == 5)
        #expect(sent.resendAt == VamoJSON.parseDate("2026-12-06T23:04:33.276Z") && sent.expiresAt == VamoJSON.parseDate("2026-12-06T23:14:03.276Z"))
        #expect(WireStub.requests.count == 1 && WireStub.requests[0].url?.path == "/api/commands/auth.sendIntentCode")
        #expect(body() == ["phone": "(415) 555-0142", "intent": "signUp"] && WireStub.requests[0].value(forHTTPHeaderField: "Authorization") == nil)
        #expect(SignInCopy.destination(sent) == "(415) 555-0142")
    }

    @Test func everyRecordedSendAndVerifyRefusalKeepsItsReasonStatusAndServerTimes() async {
        let expected: [(String, String, Int)] = [("send_resend_too_soon", "resend_too_soon", 429), ("send_invalid_phone", "invalid_phone", 400), ("send_phone_not_supported", "phone_not_supported", 400),
                                                 ("send_rate_limited", "rate_limited", 429), ("send_code_locked", "code_locked", 429)]
        for (name, reason, status) in expected {
            let error = await sendError(name)
            #expect(error?.reason == reason && error?.status == status, "\(name)")
            #expect(!(error?.endedWithoutAnAnswer ?? true), "\(name)")
        }
        let again = await sendError("send_resend_too_soon")
        #expect(again?.detail("resendAt").flatMap(VamoJSON.parseDate) != nil)
        let limited = await sendError("send_rate_limited")
        #expect(limited?.detail("retryAt").flatMap(VamoJSON.parseDate) != nil)
        for (name, reason) in [("verify_code_wrong", "code_wrong"), ("verify_wrong_intent_no_code", "no_code"), ("verify_attempt_4", "too_many_attempts"), ("verify_code_expired", "code_expired")] {
            let error = await verifyError(name)
            #expect(error?.reason == reason && error?.status == 400, "\(name)")
        }
    }

    @Test func eachIntentTurnsItsRecordedVerifyAnswerIntoTheRightOutcomeAndNothingElse() async throws {
        let signIn = try await verified("signin_verify_session", intent: .code)
        guard case .session(let ordinary, let signInResetting) = signIn else { Issue.record("sign-in did not yield a session"); return }
        #expect(!signInResetting && ordinary.next == "done" || ordinary.next != nil)
        let reset = try await verified("reset_verify_session", intent: .reset)
        guard case .session(let restricted, let resetResetting) = reset else { Issue.record("reset did not yield a session"); return }
        #expect(resetResetting && restricted.next == "setPassword")
        let token = try await verified("signup_verify_token", intent: .signUp)
        guard case .token(let completion) = token else { Issue.record("sign-up did not yield a token"); return }
        #expect(completion.expiresAt == VamoJSON.parseDate("2026-12-06T23:14:03.303Z") && completion.completionToken.hasPrefix("eyJ"))
        for (name, intent) in [("signin_verify_session", SignInFlow.Intent.signUp), ("reset_verify_session", .signUp), ("signup_verify_token", .code), ("signup_verify_token", .reset)] {
            let refused = await verifyError(name, intent: intent)
            #expect(refused?.code == "bad_response", "\(name) as \(intent)")
        }
    }

    @Test func theVerifyRequestCarriesTheSentPhoneTheCodeAndTheIntentInTheirOwnFields() async throws {
        for (intent, wire, fixture) in [(SignInFlow.Intent.code, "signIn", "signin_verify_session"), (.reset, "resetPassword", "reset_verify_session"), (.signUp, "signUp", "signup_verify_token")] {
            always(.recorded(fixture))
            _ = try await CodeFlowGateway.verify(client(), phone: "+14155550142", code: "123456", intent: intent)
            #expect(WireStub.requests.count == 1 && WireStub.requests[0].url?.path == "/api/commands/auth.verifyIntentCode", "\(wire)")
            #expect(body() == ["phone": "+14155550142", "code": "123456", "intent": wire], "\(wire)")
        }
        always(.recorded("send_ok"))
        _ = try await CodeFlowGateway.send(client(), phone: "+14155550142", intent: .reset)
        #expect(body() == ["phone": "+14155550142", "intent": "resetPassword"])
    }

    @Test func aRecordedSignUpCompletionAndItsRefusalsMapThroughTheFlow() async throws {
        always(.recorded("complete_ok"))
        let done = try await CodeFlowGateway.complete(client(), token: SignUpToken(completionToken: "tok.sig", expiresAt: Self.now), name: "Alex", password: "correct horse")
        #expect(done.next == "setup" && WireStub.requests[0].url?.path == "/api/commands/auth.completeSignUp")
        #expect(body() == ["completionToken": "tok.sig", "displayName": "Alex", "password": "correct horse"] && WireStub.requests.count == 1)
        let token = SignUpToken(completionToken: "tok.sig", expiresAt: Self.now.addingTimeInterval(600))
        for (name, focus, step) in [("complete_weak_password", SignInFlow.Focus.newPassword, true), ("complete_bad_token_code_expired", .phone, false)] {
            var flow = Self.atDetails(token)
            let ticket = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)!
            always(.recorded(name))
            let result: Result<AuthSignedIn, APIError>
            do throws(APIError) { result = .success(try await CodeFlowGateway.complete(client(), token: token, name: "Alex", password: "x")) } catch { result = .failure(error) }
            _ = flow.finishComplete(ticket, result)
            #expect(flow.focus == focus && (flow.step != .phone) == step, "\(name)")
        }
    }

    static func atDetails(_ token: SignUpToken) -> SignInFlow {
        var flow = SignInFlow(phone: "(415) 555-0142", intent: .signUp)
        let send = flow.beginSend()!
        flow.finishSend(send, .success(PhoneCodeSent(phone: "+14155550142", phoneText: "(415) 555-0142", expiresAt: now.addingTimeInterval(600), resendAt: now.addingTimeInterval(30), attemptsLeft: 5)))
        flow.setCode("123456")
        let verify = flow.beginVerify()!
        _ = flow.finishVerify(verify, .success(.token(token)), now: now)
        return flow
    }

    @Test func aLostSignUpAnswerThenTheRecordedConflictSaysTheAccountMayExistAndAnAnsweredOneDoesNot() async {
        let token = SignUpToken(completionToken: "tok.sig", expiresAt: Self.now.addingTimeInterval(600))
        let attempts: [(WireStub.Reply, String)] = [(.transport, "transport"), (.status(500, "{}"), "500"), (.status(503, "not json"), "503"), (.status(200, "{\"data\":{}}"), "undecodable 200")]
        for (lost, label) in attempts {
            var flow = Self.atDetails(token)
            var ticket = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)!
            always(lost)
            var result: Result<AuthSignedIn, APIError>
            do throws(APIError) { result = .success(try await CodeFlowGateway.complete(client(), token: token, name: "Alex", password: "correct horse")) } catch { result = .failure(error) }
            _ = flow.finishComplete(ticket, result)
            #expect(WireStub.requests.count == 1 && flow.unansweredToken == "tok.sig" && flow.step == .details(token) && flow.message == "I couldn’t continue. Try again.", "\(label): no automatic replay, still on the step")
            ticket = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)!
            always(.recorded("complete_replay_sign_up_unavailable"))
            do throws(APIError) { result = .success(try await CodeFlowGateway.complete(client(), token: token, name: "Alex", password: "correct horse")) } catch { result = .failure(error) }
            _ = flow.finishComplete(ticket, result)
            #expect(flow.intent == .login && flow.notice == SignInCopy.signUpMayExist && flow.unansweredToken == nil, "\(label)")
        }
        var flow = Self.atDetails(token)
        let ticket = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)!
        always(.recorded("complete_replay_sign_up_unavailable"))
        let result: Result<AuthSignedIn, APIError>
        do throws(APIError) { result = .success(try await CodeFlowGateway.complete(client(), token: token, name: "Alex", password: "correct horse")) } catch { result = .failure(error) }
        _ = flow.finishComplete(ticket, result)
        #expect(flow.notice == SignInCopy.startAgain)
        var other = Self.atDetails(SignUpToken(completionToken: "other.sig", expiresAt: Self.now.addingTimeInterval(600)))
        let unanswered = other.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)!
        _ = other.finishComplete(unanswered, .failure(APIError(code: "network", message: "", status: 0)))
        #expect(other.unansweredToken == "other.sig")
        other.go(.signUp)
        #expect(other.unansweredToken == nil, "a new flow starts without the old doubt")
    }

    @Test func theResetFinishAdoptsOnlyARecordedFreshSessionAndTreatsDefiniteRejectionsAsRetryable() async {
        let tokens = WireTokens(current: "reset-token")
        always(.recorded("reset_complete_ok"))
        let ok = await CodeFlowGateway.finishReset(client(tokens), password: "correct horse")
        guard case .fresh(let fresh) = ok else { Issue.record("not fresh: \(ok)"); return }
        #expect(fresh.next == "done" && WireStub.requests.count == 1 && WireStub.requests[0].url?.path == "/api/commands/auth.completeReset")
        #expect(WireStub.requests[0].value(forHTTPHeaderField: "Authorization") == "Bearer reset-token" && body() == ["password": "correct horse"])
        always(.recorded("reset_complete_weak_password"))
        let weak = await CodeFlowGateway.finishReset(client(tokens), password: "short")
        #expect(weak == .rejected("Use at least 8 characters."))
        always(.recorded("reset_complete_common_password"))
        let common = await CodeFlowGateway.finishReset(client(tokens), password: "password1")
        #expect(common == .rejected("That password is too easy to guess. Pick another one."))
        let refreshed = await tokens.refreshes
        #expect(refreshed == 0)
    }

    @Test func aRejectedOrUnconfirmedResetIsNeverReplayedAndNeverRefreshesTheSession() async {
        let tokens = WireTokens(current: "reset-token")
        for (name, label) in [("reset_complete_replay_with_old_token", "401 session_expired"), ("reset_complete_with_ordinary_session_reset_required", "403 reset_required"), ("reset_required_ordinary", "403")] {
            always(.recorded(name))
            let outcome = await CodeFlowGateway.finishReset(client(tokens), password: "correct horse")
            #expect(outcome == .unconfirmed && WireStub.requests.count == 1, "\(label)")
        }
        let first = await tokens.refreshes
        #expect(first == 0, "a 401 never triggers a refresh and so never replays the completion")
        always(.status(401, #"{"error":{"code":"unauthorized","message":"Please sign in."}}"#))
        let bare = await CodeFlowGateway.finishReset(client(tokens), password: "correct horse")
        let second = await tokens.refreshes
        #expect(bare == .unconfirmed && WireStub.requests.count == 1 && second == 0)
    }

    @Test func aLostResetAnswerStaysOnTheScreenWithNeutralCopyAndIsNotReplayedAutomatically() async {
        let tokens = WireTokens(current: "reset-token")
        let lost: [(WireStub.Reply, String)] = [(.transport, "transport"), (.status(500, "{}"), "500"), (.status(502, "bad gateway"), "502"), (.status(503, #"{"error":{"code":"unavailable","message":"x"}}"#), "503"),
                                                (.status(200, "{\"data\":{}}"), "undecodable 200"), (.status(200, "not json"), "garbage 200")]
        for (reply, label) in lost {
            always(reply)
            let outcome = await CodeFlowGateway.finishReset(client(tokens), password: "correct horse")
            #expect(outcome == .unanswered(SignInCopy.resetUnanswered) && WireStub.requests.count == 1, "\(label)")
        }
        always(.recorded("send_rate_limited"))
        let refused = await CodeFlowGateway.finishReset(client(tokens), password: "correct horse")
        #expect(refused == .refused("Too many tries. Please wait a bit and try again."))
        let refreshed = await tokens.refreshes
        #expect(refreshed == 0)
    }

    @Test func theRecordedPasswordLoginAnswersAreIdenticalForAWrongPairAndAnUnknownNumber() async {
        let pair = AuthWireFixtures.get("password_wrong_pair"), unknown = AuthWireFixtures.get("password_unknown_number")
        #expect(pair.status == unknown.status && pair.body == unknown.body)
        always(.recorded("password_wrong_pair"))
        var failure: APIError?
        do throws(APIError) { _ = try await client().run(.authSignIn, AuthSignInInput(phone: "(415) 555-0001", password: "x")) } catch { failure = error }
        var flow = SignInFlow(phone: "(415) 555-0001")
        let ticket = flow.beginLogin(passwordFilled: true)!
        _ = flow.finishLogin(ticket, .failure(failure!))
        #expect(flow.message == "That number and password don’t match." && flow.focus == .password)
    }

    @Test func recordedSendAndVerifyRefusalsDriveTheFlowWithoutLeakingServerText() async {
        func driven(_ name: String) async -> SignInFlow {
            var flow = SignInFlow(phone: "(415) 555-0001", intent: .code)
            let send = flow.beginSend()!
            let sent = PhoneCodeSent(phone: "+14155550001", phoneText: "(415) 555-0001", expiresAt: Self.now.addingTimeInterval(600), resendAt: Self.now.addingTimeInterval(30), attemptsLeft: 5)
            flow.finishSend(send, .success(sent))
            flow.setCode("123456")
            let ticket = flow.beginVerify()!
            let error = await verifyError(name)
            _ = flow.finishVerify(ticket, .failure(error!), now: Self.now.addingTimeInterval(31))
            return flow
        }
        var flow = await driven("verify_code_wrong")
        #expect(flow.message == "That code isn’t right." && flow.focus == .code && flow.codeUsable)
        for name in ["verify_wrong_intent_no_code", "verify_attempt_4", "verify_code_expired"] {
            flow = await driven(name)
            #expect(!flow.codeUsable && flow.focus == .resend, "\(name)")
        }
        #expect(SignInCopy.reasons["no_account"] == nil)
    }
}
