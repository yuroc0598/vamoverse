import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private static let sentJSON = #"{"data":{"phone":"+14155550100","phoneText":"(415) 555-0100","expiresAt":"2027-01-15T08:10:00.000Z","resendAt":"2027-01-15T08:00:30.000Z","attemptsLeft":5}}"#
    private static let verifiedJSON = #"{"data":{"actor":{"userId":"u1","phone":"+14155550100","phoneText":"(415) 555-0100","displayName":"Dave Kim","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1"},"phone":"+14155550100","phoneText":"(415) 555-0100"}}"#
    private static func meJSON(_ phone: String) -> String { #"{"data":{"userId":"u1","phone":"\#(phone)","phoneText":"x","displayName":"Dave Kim","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1"}}"# }
    private static func failure(_ code: String, _ reason: String, _ extra: String = "") -> String { #"{"error":{"code":"\#(code)","message":"m","details":{"reason":"\#(reason)"\#(extra)}}}"# }

    private final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var value: Date
        init(_ value: Date) { self.value = value }
        var date: Date { lock.withLock { value } }
        func set(_ next: Date) { lock.withLock { value = next } }
    }

    private actor Gate {
        private var release: CheckedContinuation<Void, Never>?
        private var started: CheckedContinuation<Void, Never>?
        private var isStarted = false
        func token() async -> String? {
            isStarted = true
            started?.resume(); started = nil
            await withCheckedContinuation { release = $0 }
            return "tok_123"
        }
        func waitStarted() async { if isStarted { return }; await withCheckedContinuation { started = $0 } }
        func open() { release?.resume(); release = nil }
    }

    private func gated(_ gate: Gate) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { await gate.token() })
    }

    private static let t0 = ChangeMobileTests.fixedDate("2027-01-15T08:00:00.000Z")
    private static let t1 = ChangeMobileTests.fixedDate("2027-01-15T08:01:00.000Z")

    private final class Viewer: @unchecked Sendable {
        private let lock = NSLock()
        private var scope = "u1#1"
        var current: String { lock.withLock { scope } }
        func signInAgain() { lock.withLock { scope = "u1#2" } }
    }

    @MainActor private func engine(_ api: APIClient, hasPassword: Bool = true, at: Date = APIClientTests.t0, allowResend: Bool = true, clock: Clock? = nil, phone: String = "+14155550111", user: String? = "u1", viewer: Viewer? = nil) -> (ChangeMobileEngine, Clock) {
        let clock = clock ?? Clock(at)
        var same: (@MainActor @Sendable () -> Bool)?
        if let viewer { same = { viewer.current == "u1#1" } }
        let engine = ChangeMobileEngine(api: api, currentPhone: phone, currentUserId: user, currentText: "(415) 555-0111", hasPassword: hasPassword, allowResend: allowResend,
                                        sameViewer: same, clock: { clock.date })
        return (engine, clock)
    }

    private static func route(_ table: [String: (Int, String)]) -> @Sendable (URLRequest) throws -> (Int, Data) {
        { request in
            let name = request.url?.lastPathComponent ?? ""
            if let (status, body) = table[name] { return (status, Data(body.utf8)) }
            return (500, Data(#"{"error":{"code":"internal","message":"m"}}"#.utf8))
        }
    }

    @MainActor private func toCode(_ engine: ChangeMobileEngine) async {
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.flow.sent?.phone == "+14155550100")
    }

    @Test @MainActor func startIssuesTheCodeStepClearsThePasswordAndKeepsTheDraft() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        #expect(!engine.canStart)
        engine.password = "pw"
        #expect(engine.canStart)
        let event = await engine.start()
        #expect(event == nil && engine.flow.sent?.phone == "+14155550100" && engine.password.isEmpty && engine.code.isEmpty && engine.flow.draft == "415 555 0100")
        #expect(StubProtocol.requests.count == 1)
        let body = String(decoding: StubProtocol.requests[0].httpBody ?? Data(), as: UTF8.self)
        #expect(body.contains(#""currentPassword":"pw""#) && body.contains(#""phone":"415 555 0100""#))
        let repeated = await engine.start()
        #expect(repeated == nil && StubProtocol.requests.count == 1, "Start is not available from the code step")
    }

    @Test @MainActor func aPasswordlessAccountStartsWithNoPasswordKey() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let (engine, _) = engine(client(), hasPassword: false)
        engine.setDraft("415 555 0100")
        #expect(engine.canStart)
        _ = await engine.start()
        #expect(!String(decoding: StubProtocol.requests[0].httpBody ?? Data(), as: UTF8.self).contains("currentPassword"))
    }

    @Test @MainActor func aWrongPasswordClearsThePasswordKeepsTheNumberAndShowsTheApprovedLine() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (400, Self.failure("bad_request", "wrong_password", #","attemptsLeft":4,"field":"currentPassword""#))]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "bad"
        _ = await engine.start()
        #expect(engine.password.isEmpty && engine.flow.draft == "415 555 0100" && engine.flow.step == .number)
        #expect(engine.failureLine(context: .start) == "That current password didn’t match." && !engine.canStart)
    }

    @Test @MainActor func aRateLimitCountsDownFromTheServerTimeDisablesSendAndReEnablesAtZero() async throws {
        let retry = "2027-01-15T08:00:45.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (429, Self.failure("rate_limited", "rate_limited", #","retryAt":"\#(retry)""#))]))
        let (engine, clock) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.failureLine(context: .start) == "Try again later · 0:45" && !engine.canStart)
        clock.set(Self.t0.addingTimeInterval(30))
        #expect(engine.failureLine(context: .start) == "Try again later · 0:15" && !engine.canStart)
        clock.set(Self.t0.addingTimeInterval(45))
        #expect(engine.failureLine(context: .start) == nil)
        engine.password = "pw"
        #expect(engine.canStart)
        let count = StubProtocol.requests.count
        _ = await engine.start()
        #expect(StubProtocol.requests.count == count + 1, "nothing was sent before the user acted")
    }

    @Test @MainActor func anUnavailableRefusalWithAServerTimeCountsDownAcrossTheHourBoundaryAndReEnablesAtZero() async throws {
        let retry = "2027-01-15T09:00:00.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (503, Self.failure("unavailable", "auth_unavailable", #","retryAt":"\#(retry)""#))]))
        let (engine, clock) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.failureLine(context: .start) == "Try again later · 1:00:00" && !engine.canStart)
        clock.set(Self.t0.addingTimeInterval(1))
        #expect(engine.failureLine(context: .start) == "Try again later · 59:59" && !engine.canStart)
        clock.set(Self.t0.addingTimeInterval(3_599))
        #expect(engine.failureLine(context: .start) == "Try again later · 0:01" && !engine.canStart)
        clock.set(Self.t0.addingTimeInterval(3_600))
        #expect(engine.failureLine(context: .start) == nil && engine.canStart)
        #expect(StubProtocol.requests.count == 1, "nothing is sent when the wait ends")
    }

    @Test @MainActor func editingAfterExpiryKeepsTheExpiredNoteAndTheNewCodePath() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (400, Self.failure("bad_request", "code_expired"))]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.flow.step == .number && engine.failureLine(context: .start) == "Code expired." && engine.startLabel == "Send new code")
        engine.edit()
        #expect(engine.flow.failure == .codeExpired && engine.failureLine(context: .start) == "Code expired." && engine.startLabel == "Send new code", "the pop keeps the expired flag")
        #expect(engine.flow.draft == "415 555 0100", "the number is kept")
    }

    @Test @MainActor func timerExpiryPopsToTheNumberEntryKeepingTheExpiredNoteAndTheNewCodePath() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        clock.set(Self.t0.addingTimeInterval(601))
        engine.expireIfNeeded()
        #expect(engine.flow.step == .number && engine.flow.sent == nil, "the timer expiry pops the verify screen with no verify call")
        engine.edit()
        #expect(engine.flow.failure == .codeExpired && engine.failureLine(context: .start) == "Code expired." && engine.startLabel == "Send new code", "the pop keeps the expired flag end to end")
        #expect(engine.flow.draft == "415 555 0100" && engine.password.isEmpty && engine.code.isEmpty, "the number is kept and the secrets are cleared")
    }

    @Test @MainActor func tooManyAttemptsExhaustsTheCodeAndUsesTheNewCodePathWithNoCountdown() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (400, Self.failure("bad_request", "too_many_attempts"))]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.flow.step == .number && engine.failureLine(context: .start) == "Code expired." && engine.startLabel == "Send new code")
        #expect(engine.flow.holdUntil == Self.t0.addingTimeInterval(30), "only the retained server resend cooldown of that number remains, never an invented countdown for the exhausted code")
    }

    @Test @MainActor func aMissingServerTimeShowsPlainTryAgainLaterAndGatesNothing() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (503, Self.failure("unavailable", "auth_unavailable"))]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.failureLine(context: .start) == "Try again later." && engine.canStart)
    }

    @Test @MainActor func aReauthRequiredStartKeepsTheDraftAndOffersNoAutomaticSignOut() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (403, Self.failure("forbidden", "reauth_required"))]))
        let (engine, _) = engine(client(), hasPassword: false)
        engine.setDraft("415 555 0100")
        let event = await engine.start()
        #expect(event == nil && engine.flow.failure == .reauthRequired && engine.flow.draft == "415 555 0100")
        #expect(engine.failureLine(context: .start) == "Sign in again to continue.")
    }

    @Test @MainActor func aSuccessfulVerifyCompletesAndClearsEveryEntry() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (200, Self.verifiedJSON)]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123 456"
        #expect(engine.canVerify)
        let event = await engine.verify()
        guard case .completed(let verified)? = event else { Issue.record("expected completed"); return }
        #expect(verified.phone == "+14155550100" && engine.flow.isDone && engine.code.isEmpty && engine.password.isEmpty)
        #expect(String(decoding: StubProtocol.requests[1].httpBody ?? Data(), as: UTF8.self).contains(#""code":"123456""#))
        #expect(StubProtocol.requests.map { $0.url?.lastPathComponent } == ["account.changePhoneStart", "account.changePhoneVerify"])
    }

    @Test @MainActor func aWrongCodeStaysOnVerifyWithTheApprovedLineAndAllowsCorrection() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (400, Self.failure("bad_request", "code_wrong", #","attemptsLeft":4,"field":"code""#))]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "111111"
        _ = await engine.verify()
        #expect(engine.flow.sent?.attemptsLeft == 4 && engine.failureLine(context: .verify) == "That code didn't match." && engine.code == "111111")
        engine.code = "222222"
        #expect(engine.canVerify)
    }

    @Test @MainActor func anExpiredCodeReturnsToTheNumberEntryOfferingSendNewCodeAndSendsNothing() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (400, Self.failure("bad_request", "code_expired"))]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.flow.step == .number && engine.flow.draft == "415 555 0100" && engine.password.isEmpty && engine.code.isEmpty)
        #expect(engine.failureLine(context: .start) == "Code expired." && engine.startLabel == "Send new code")
        #expect(StubProtocol.requests.count == 2, "no automatic send and no Resend on an expired challenge")
    }

    @Test @MainActor func anUnknownVerifyNeverReplaysAndOnlyTheProfileCheckCanConclude() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (500, #"{"error":{"code":"internal","message":"m"}}"#), "account.me": (200, Self.meJSON("+14155550100"))]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.flow.unconfirmed && engine.failureLine(context: .verify) == "Couldn't confirm the change.")
        #expect(!engine.canVerify && engine.canCheck)
        let blind = await engine.verify()
        #expect(blind == nil && StubProtocol.requests.count == 2, "no blind Verify replay")
        let event = await engine.checkProfile()
        guard case .completed(let verified)? = event else { Issue.record("expected completed"); return }
        #expect(verified.phone == "+14155550100" && StubProtocol.requests.map { $0.url?.lastPathComponent } == ["account.changePhoneStart", "account.changePhoneVerify", "account.me"])
    }

    @Test @MainActor func aProfileCheckThatShowsTheOldNumberClaimsNothingAndReturnsToNumberEntry() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (500, #"{"error":{"code":"internal","message":"m"}}"#), "account.me": (200, Self.meJSON("+14155550111"))]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        let event = await engine.checkProfile()
        #expect(event == nil && !engine.flow.isDone && engine.flow.step == .number && engine.flow.failure == .notChanged)
        #expect(engine.failureLine(context: .start) == "Couldn't confirm the change." && StubProtocol.requests.count == 3)
    }

    @Test @MainActor func aProfileCheckThatCannotReadStaysUnconfirmedAndCanBeRepeated() async throws {
        StubProtocol.reset { request in
            switch request.url?.lastPathComponent {
            case "account.changePhoneStart": return (200, Data(Self.sentJSON.utf8))
            case "account.changePhoneVerify": return (500, Data(#"{"error":{"code":"internal","message":"m"}}"#.utf8))
            default: throw URLError(.networkConnectionLost)
            }
        }
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        let event = await engine.checkProfile()
        #expect(event == nil && engine.flow.unconfirmed && !engine.flow.isDone && engine.canCheck)
    }

    @Test @MainActor func aThirdNumberOnTheProfileIsTheChangedElsewhereState() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (409, Self.failure("conflict", "phone_changed"))]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.flow.step == .number && engine.failureLine(context: .start) == "Your mobile number changed.")
    }

    @Test @MainActor func resendFollowsTheServerGateAcknowledgesAndNeverOnAnExpiredChallenge() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneResend": (200, Self.sentJSON)]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        #expect(!engine.canResend && engine.resendWaitLine == "Try again later · 0:30")
        let early = await engine.resend()
        #expect(early == nil && StubProtocol.requests.count == 1)
        clock.set(Self.t1)
        #expect(engine.canResend && engine.resendWaitLine == nil)
        engine.code = "123"
        _ = await engine.resend()
        #expect(engine.notice == .codeRequested && engine.code.isEmpty && StubProtocol.requests.last?.url?.lastPathComponent == "account.changePhoneResend")
        engine.code = "1"
        #expect(engine.notice == nil, "typing clears the acknowledgement")
    }

    @Test @MainActor func aResendThatFindsNoPendingCodeReturnsToNumberEntryWithExpired() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneResend": (400, Self.failure("bad_request", "no_code"))]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        clock.set(Self.t1)
        _ = await engine.resend()
        #expect(engine.flow.step == .number && engine.failureLine(context: .start) == "Code expired." && engine.password.isEmpty)
    }

    @Test @MainActor func anUnauthorizedAnswerIsHandedToTheCallerAndTheEngineSignsNothingOut() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (401, #"{"error":{"code":"unauthorized","message":"Please sign in.","details":{"reason":"session_expired"}}}"#)]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        let event = await engine.start()
        guard case .unauthorized(let error)? = event else { Issue.record("expected unauthorized"); return }
        #expect(error.status == 401 && StubProtocol.requests.count == 1)
    }

    @Test @MainActor func editNumberKeepsOnlyTheDraftAndALateVerifyAnswerIsIgnored() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (200, Self.verifiedJSON)]))
        let gate = Gate()
        let (engine, _) = engine(client())
        await toCode(engine)
        let slow = ChangeMobileEngine(api: gated(gate), currentPhone: "+14155550111", currentText: "x", hasPassword: true)
        engine.edit()
        #expect(engine.flow.step == .number && engine.flow.draft == "415 555 0100" && engine.password.isEmpty && engine.code.isEmpty)
        // a Verify in flight when the user edits is ignored: use the gated client for the in-flight request
        slow.setDraft("415 555 0100")
        slow.password = "pw"
        let pending = Task { await slow.start() }
        await gate.waitStarted()
        slow.edit()
        await gate.open()
        let event = await pending.value
        #expect(event == nil && slow.flow.step == .number && slow.flow.sent == nil && !slow.flow.isDone)
    }

    @Test @MainActor func leavingTheFlowClearsEverythingAndIgnoresInFlightAnswers() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let gate = Gate()
        let slow = ChangeMobileEngine(api: gated(gate), currentPhone: "+14155550111", currentText: "x", hasPassword: true)
        slow.setDraft("415 555 0100")
        slow.password = "pw"
        let pending = Task { await slow.start() }
        await gate.waitStarted()
        slow.depart()
        await gate.open()
        let event = await pending.value
        #expect(event == nil && slow.departed && slow.flow.draft.isEmpty && slow.password.isEmpty && slow.flow.sent == nil)
        #expect(StubProtocol.requests.isEmpty, "a departed step never posts")
        let later = await slow.start()
        #expect(later == nil)
    }

    @Test @MainActor func theEngineNotifiesItsViewOnEveryStateChange() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let (engine, _) = engine(client())
        var changes = 0
        engine.didChange = { changes += 1 }
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(changes >= 4)
    }

    private static let t2 = ChangeMobileTests.fixedDate("2027-01-15T08:10:00.000Z")

    @Test @MainActor func aSameNumberNeutralStartThenAnUnknownVerifyNeverShowsSuccessOnTheUnchangedReadBack() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (500, #"{"error":{"code":"internal","message":"m"}}"#), "account.me": (200, Self.meJSON("+14155550100"))]))
        let (engine, _) = engine(client(), phone: "+14155550100")
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        let event = await engine.checkProfile()
        #expect(event == nil && !engine.flow.isDone && engine.flow.failure == .notChanged && engine.flow.step == .number)
        #expect(engine.failureLine(context: .start) == "Couldn't confirm the change.")
    }

    @Test @MainActor func aReadBackAnsweredForAnotherAccountOrASwitchedSessionClaimsNothing() async throws {
        let other = #"{"data":{"userId":"u2","phone":"+14155550100","phoneText":"x","displayName":"Eve","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p2"}}"#
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (500, #"{"error":{"code":"internal","message":"m"}}"#), "account.me": (200, other)]))
        let (engine, _) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        let event = await engine.checkProfile()
        #expect(event == nil && !engine.flow.isDone && engine.flow.unconfirmed && engine.flow.failure == .unknown && engine.canCheck)
    }

    @Test @MainActor func typingANewNumberKeepsTheApplicableCountdownVisibleAndSendDisabled() async throws {
        let retry = "2027-01-15T08:00:45.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (429, Self.failure("rate_limited", "rate_limited", #","retryAt":"\#(retry)""#))]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.failureLine(context: .start) == "Try again later · 0:45" && engine.waitLine(for: .start) == nil, "the failure line carries it")
        engine.setDraft("415 555 0199")
        #expect(engine.flow.failure == nil && engine.failureLine(context: .start) == nil)
        #expect(engine.waitLine(for: .start) == "Try again later · 0:45" && !engine.canStart, "typing cannot hide an applicable wait")
    }

    @Test @MainActor func aResendTooSoonAtStartBlocksTheSameNumberOnlyWhileADifferentNumberCanStart() async throws {
        let at = "2027-01-15T08:00:30.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (429, Self.failure("rate_limited", "resend_too_soon", #","resendAt":"\#(at)""#))]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(!engine.canStart && engine.waitLine(for: .start) == nil && engine.failureLine(context: .start) == "Try again later · 0:30")
        engine.setDraft("415 555 0199")
        #expect(engine.canStart && engine.waitLine(for: .start) == nil)
    }

    @Test @MainActor func anUnknownStartIsNeutralClearsThePasswordAndOffersAnExplicitTryAgainThatIsAnotherStart() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (500, #"{"error":{"code":"internal","message":"m"}}"#)]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        let event = await engine.start()
        #expect(event == nil && engine.failureLine(context: .start) == "We couldn't confirm that. Try again." && engine.startLabel == "Try again")
        #expect(engine.password.isEmpty && !engine.canStart, "the password must be re-entered; nothing is retried on its own")
        #expect(StubProtocol.requests.count == 1)
        engine.password = "pw"
        #expect(engine.canStart)
        _ = await engine.start()
        #expect(StubProtocol.requests.count == 2 && StubProtocol.requests.allSatisfy { $0.url?.lastPathComponent == "account.changePhoneStart" })
    }

    @Test @MainActor func anUnknownResendReturnsToNumberEntryWithTheNeutralLineAndNeverReplays() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneResend": (502, #"{"error":{"code":"internal","message":"m"}}"#)]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        clock.set(Self.t1)
        _ = await engine.resend()
        #expect(engine.flow.step == .number && engine.failureLine(context: .verify) == "We couldn't confirm that. Try again." && engine.startLabel == "Try again" && engine.password.isEmpty)
        #expect(StubProtocol.requests.map { $0.url?.lastPathComponent } == ["account.changePhoneStart", "account.changePhoneResend"])
    }

    @Test @MainActor func reauthRequiredShowsSignInOnlyForAPasswordlessAccountAndAPasswordAccountJustRestarts() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (403, Self.failure("forbidden", "reauth_required"))]))
        let (passwordless, _) = engine(client(), hasPassword: false)
        passwordless.setDraft("415 555 0100")
        _ = await passwordless.start()
        #expect(passwordless.offersSignIn && passwordless.failureLine(context: .start) == "Sign in again to continue.")
        let (withPassword, _) = engine(client(), hasPassword: true)
        withPassword.setDraft("415 555 0100")
        withPassword.password = "pw"
        _ = await withPassword.start()
        #expect(!withPassword.offersSignIn && withPassword.failureLine(context: .start) == nil && withPassword.password.isEmpty && withPassword.canStart == false)
        withPassword.password = "pw"
        #expect(withPassword.canStart, "restarts at number entry by re-entering the current password; no forced sign-out")
    }

    @Test @MainActor func anExpiredChallengeLeavesVerifyForTheStartPathAndNothingIsSent() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        clock.set(Self.t2.addingTimeInterval(-1))
        engine.code = "123456"
        #expect(engine.canVerify)
        clock.set(Self.t2)
        #expect(!engine.canVerify && !engine.canResend && engine.flow.sent != nil)
        engine.expireIfNeeded()
        #expect(engine.flow.step == .number && engine.failureLine(context: .start) == "Code expired." && engine.startLabel == "Send new code")
        #expect(engine.code.isEmpty && engine.password.isEmpty && StubProtocol.requests.count == 1)
    }

    @Test @MainActor func aLockThatOutlastsTheChallengeStaysVisibleAndGatesStartAfterExpiry() async throws {
        let lock = "2027-01-15T09:00:00.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (429, Self.failure("rate_limited", "code_locked", #","retryAt":"\#(lock)""#))]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.failureLine(context: .verify) == "Try again later · 1:00:00" && !engine.canVerify && !engine.canResend)
        clock.set(Self.t2)
        engine.expireIfNeeded()
        #expect(engine.flow.step == .number && engine.failureLine(context: .start) == "Code expired.")
        #expect(engine.waitLine(for: .start) == "Try again later · 50:00", "the applicable lock stays visible beside Code expired.")
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        #expect(engine.waitLine(for: .start) == "Try again later · 50:00" && !engine.canStart)
        clock.set(Self.t0.addingTimeInterval(3_600))
        #expect(engine.waitLine(for: .start) == nil && engine.canStart && StubProtocol.requests.count == 2, "nothing sent at zero")
    }

    @Test @MainActor func theCodeRequestedNoticeStaysBesideAVisibleResendCountdown() async throws {
        let again = #"{"data":{"phone":"+14155550100","phoneText":"(415) 555-0100","expiresAt":"2027-01-15T08:11:00.000Z","resendAt":"2027-01-15T08:01:30.000Z","attemptsLeft":5}}"#
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneResend": (200, again)]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        clock.set(Self.t1)
        _ = await engine.resend()
        #expect(engine.notice == .codeRequested && engine.resendWaitLine == "Try again later · 0:30" && !engine.canResend)
        clock.set(Self.t1.addingTimeInterval(30))
        #expect(engine.notice == .codeRequested && engine.resendWaitLine == nil && engine.canResend)
    }

    @Test @MainActor func aSameUserReSignInBeforeDispatchSendsNothingAndAbandonsTheAttempt() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let viewer = Viewer()
        let (engine, _) = engine(client(), viewer: viewer)
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        viewer.signInAgain()
        let event = await engine.start()
        #expect(event == nil && StubProtocol.requests.isEmpty && engine.departed && engine.flow.draft.isEmpty && engine.password.isEmpty)
    }

    @Test @MainActor func aSameUserReSignInDuringTheTokenReadSendsNothing() async throws {
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON)]))
        let gate = Gate()
        let viewer = Viewer()
        let engine = ChangeMobileEngine(api: gated(gate), currentPhone: "+14155550111", currentUserId: "u1", currentText: "x", hasPassword: true, sameViewer: { viewer.current == "u1#1" })
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        let pending = Task { await engine.start() }
        await gate.waitStarted()
        viewer.signInAgain()
        await gate.open()
        let event = await pending.value
        #expect(event == nil && StubProtocol.requests.isEmpty && engine.departed, "the bound transport refuses to post for another sign-in generation")
    }

    @Test @MainActor func aSameUserReSignInWhileTheAnswerIsInFlightNeverLandsOrClaims() async throws {
        let viewer = Viewer()
        StubProtocol.reset { request in
            viewer.signInAgain()
            return (200, Data(Self.verifiedJSON.utf8))
        }
        let (engine, _) = engine(client(), viewer: viewer)
        // reach the code step under the original viewer first
        StubProtocol.reset { request in (200, Data(Self.sentJSON.utf8)) }
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.flow.sent != nil)
        engine.code = "123456"
        StubProtocol.reset { _ in
            viewer.signInAgain()
            return (200, Data(Self.verifiedJSON.utf8))
        }
        let event = await engine.verify()
        #expect(event == nil && !engine.flow.isDone && engine.departed, "a Verify answered after a re-sign-in is never applied, toasted or navigated")
    }

    @Test @MainActor func aReadBackBoundToAReSignedInGenerationClaimsNothing() async throws {
        let viewer = Viewer()
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (500, #"{"error":{"code":"internal","message":"m"}}"#)]))
        let (engine, _) = engine(client(), viewer: viewer)
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.flow.unconfirmed)
        viewer.signInAgain()
        StubProtocol.reset(Self.route(["account.me": (200, Self.meJSON("+14155550100"))]))
        let event = await engine.checkProfile()
        #expect(event == nil && !engine.flow.isDone && StubProtocol.requests.isEmpty)
    }

    @Test @MainActor func aDirectVerifyThatIsASameNumberOrWrongActorSuccessStaysUnconfirmed() async throws {
        let sameNumber = #"{"data":{"actor":{"userId":"u1","phone":"+14155550100","phoneText":"(415) 555-0100","displayName":"Dave Kim","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1"},"phone":"+14155550100","phoneText":"(415) 555-0100"}}"#
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (200, sameNumber)]))
        let (original, _) = engine(client(), phone: "+14155550100")
        await toCode(original)
        original.code = "123456"
        let none = await original.verify()
        #expect(none == nil && !original.flow.isDone && original.flow.unconfirmed, "target equals the captured original: no success claim")
        let wrongActor = #"{"data":{"actor":{"userId":"u9","phone":"+14155550100","phoneText":"x","displayName":"Eve","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p9"},"phone":"+14155550100","phoneText":"x"}}"#
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (200, wrongActor)]))
        let (other, _) = engine(client())
        await toCode(other)
        other.code = "123456"
        let wrong = await other.verify()
        #expect(wrong == nil && !other.flow.isDone && other.flow.unconfirmed && other.canCheck)
    }

    @Test @MainActor func aCodeLockAnsweredAtStartHoldsTheWholeFlowWithAVisibleCountdown() async throws {
        let lock = "2027-01-16T08:00:00.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (429, Self.failure("rate_limited", "code_locked", #","retryAt":"\#(lock)""#))]))
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.flow.holdWait(for: .start, now: engine.now) == 86_400 && !engine.canStart)
        #expect(engine.failureLine(context: .start) == "Try again later · 24:00:00")
    }

    @Test @MainActor func aCodeLockAnsweredAtResendHoldsVerifyResendAndStartUntilTheServerRetryAtThenReEnablesWithoutSending() async throws {
        let lock = "2027-01-15T08:05:00.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneResend": (429, Self.failure("rate_limited", "code_locked", #","retryAt":"\#(lock)""#))]))
        let (engine, clock) = engine(client())
        await toCode(engine)
        clock.set(Self.t1)
        engine.code = "123456"
        _ = await engine.resend()
        #expect(engine.failureLine(context: .verify) == "Try again later · 4:00" && !engine.canVerify && !engine.canResend, "the whole flow is locked, Verify included")
        engine.edit()
        engine.setDraft("415 555 0199")
        engine.password = "pw"
        #expect(!engine.canStart && engine.waitLine(for: .start) == "Try again later · 4:00", "Start is locked too, for any number")
        let count = StubProtocol.requests.count
        clock.set(Self.t0.addingTimeInterval(299))
        #expect(!engine.canStart && engine.waitLine(for: .start) == "Try again later · 0:01")
        clock.set(Self.t0.addingTimeInterval(300))
        #expect(engine.canStart && engine.waitLine(for: .start) == nil && StubProtocol.requests.count == count, "eligible at zero; nothing is sent automatically")
    }

    @Test @MainActor func aCodeLockAnsweredAtStartKeepsStartLockedForEveryNumberUntilRetryAtThenEligible() async throws {
        let lock = "2027-01-15T08:05:00.000Z"
        StubProtocol.reset(Self.route(["account.changePhoneStart": (429, Self.failure("rate_limited", "code_locked", #","retryAt":"\#(lock)""#))]))
        let (engine, clock) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        #expect(!engine.canStart && engine.failureLine(context: .start) == "Try again later · 5:00")
        engine.setDraft("415 555 0199")
        engine.password = "pw"
        #expect(!engine.canStart && engine.waitLine(for: .start) == "Try again later · 5:00", "a different number does not escape an account-wide lock")
        clock.set(Self.t0.addingTimeInterval(300))
        #expect(engine.canStart && StubProtocol.requests.count == 1)
    }

    private actor ReadGate {
        private var armed = false
        private var isStarted = false
        private var release: CheckedContinuation<Void, Never>?
        private var started: CheckedContinuation<Void, Never>?
        func arm() { armed = true; isStarted = false }
        func token() async -> String? {
            if armed {
                armed = false
                isStarted = true
                started?.resume(); started = nil
                await withCheckedContinuation { release = $0 }
            }
            return "tok_123"
        }
        func waitStarted() async { if isStarted { return }; await withCheckedContinuation { started = $0 } }
        func open() { release?.resume(); release = nil }
    }

    @Test @MainActor func aSameUserReSignInWhileTheBoundAccountReadIsDelayedPostsNothingAndClaimsNothing() async throws {
        let gate = ReadGate()
        let viewer = Viewer()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        let api = APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { await gate.token() })
        StubProtocol.reset(Self.route(["account.changePhoneStart": (200, Self.sentJSON), "account.changePhoneVerify": (500, #"{"error":{"code":"internal","message":"m"}}"#), "account.me": (200, Self.meJSON("+14155550100"))]))
        var same: (@MainActor @Sendable () -> Bool)?
        same = { viewer.current == "u1#1" }
        let engine = ChangeMobileEngine(api: api, currentPhone: "+14155550111", currentUserId: "u1", currentText: "x", hasPassword: true, sameViewer: same)
        await toCode(engine)
        engine.code = "123456"
        _ = await engine.verify()
        #expect(engine.flow.unconfirmed)
        let before = StubProtocol.requests.count
        await gate.arm()
        let pending = Task { await engine.checkProfile() }
        await gate.waitStarted()
        viewer.signInAgain()
        await gate.open()
        let event = await pending.value
        #expect(event == nil && !engine.flow.isDone && engine.departed && StubProtocol.requests.count == before, "the delayed read never posts for the new sign-in generation")
    }

    @Test @MainActor func theLineCountsDownToItsOwnServerTimeNotAnotherHoldsDeadline() async throws {
        let sends = "2027-01-15T08:00:45.000Z"
        StubProtocol.reset { request in
            let draft = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            if draft.contains("0100") { return (429, Data(Self.failure("rate_limited", "resend_too_soon", #","resendAt":"2027-01-15T08:02:00.000Z""#).utf8)) }
            return (429, Data(Self.failure("rate_limited", "rate_limited", #","retryAt":"\#(sends)""#).utf8))
        }
        let (engine, _) = engine(client())
        engine.setDraft("415 555 0100")
        engine.password = "pw"
        _ = await engine.start()
        engine.setDraft("415 555 0199")
        engine.password = "pw"
        _ = await engine.start()
        #expect(engine.failureLine(context: .start) == "Try again later · 0:45", "not A's 2:00 deadline")
    }

    @Test @MainActor func aLateRefusalForTheNumberThatWasReplacedNeverShowsItsTimerBesideTheEligibleOne() async throws {
        let gate = Gate()
        StubProtocol.reset(Self.route(["account.changePhoneStart": (429, Self.failure("rate_limited", "resend_too_soon", #","resendAt":"2027-01-15T08:00:30.000Z""#))]))
        let engine = ChangeMobileEngine(api: gated(gate), currentPhone: "+14155550111", currentUserId: "u1", currentText: "x", hasPassword: false, clock: { Self.t0 })
        engine.setDraft("415 555 0100")
        let pending = Task { await engine.start() }
        await gate.waitStarted()
        engine.setDraft("415 555 0199")
        await gate.open()
        _ = await pending.value
        #expect(engine.failureLine(context: .start) == nil && engine.waitLine(for: .start) == nil && engine.canStart, "B is eligible and shows no timer")
        engine.setDraft("415 555 0100")
        #expect(!engine.canStart && engine.waitLine(for: .start) == "Try again later · 0:30", "A is still gated and its timer shows beside A only")
    }
}
