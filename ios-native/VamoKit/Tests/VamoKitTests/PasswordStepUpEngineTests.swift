import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private static let t0 = ChangeMobileTests.fixedDate("2027-01-15T08:00:00.000Z")
    private static let proofJSON = #"{"data":{"proof":"pwp_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOP","expiresAt":"2027-01-15T08:10:00.000Z"}}"#
    private static let sentJSON = #"{"data":{"phoneText":"(415) 555-0111","expiresAt":"2027-01-15T08:10:00.000Z","resendAt":"2027-01-15T08:00:30.000Z","attemptsLeft":5}}"#
    private static let changedJSON = #"{"data":{"changed":true,"signedOutOtherDevices":2}}"#
    private static func refusal(_ status: Int, _ code: String, _ reason: String, _ extra: String = "") -> (Int, String) {
        (status, #"{"error":{"code":"\#(code)","message":"server words","details":{"reason":"\#(reason)"\#(extra)}}}"#)
    }

    private final class StepClock: @unchecked Sendable {
        private let lock = NSLock()
        private var value: Date
        init(_ value: Date) { self.value = value }
        var date: Date { lock.withLock { value } }
        func set(_ next: Date) { lock.withLock { value = next } }
    }

    private static func routeStep(_ table: [String: (Int, String)]) -> @Sendable (URLRequest) throws -> (Int, Data) {
        { request in
            let name = request.url?.lastPathComponent ?? ""
            if let (status, body) = table[name] { return (status, Data(body.utf8)) }
            return (500, Data(#"{"error":{"code":"internal","message":"m"}}"#.utf8))
        }
    }

    @MainActor private func stepEngine(_ api: APIClient, hasPassword: Bool = true, clock: StepClock = StepClock(APIClientTests.t0), same: (@MainActor @Sendable () -> Bool)? = nil) -> (PasswordStepUpEngine, StepClock) {
        (PasswordStepUpEngine(api: api, hasPassword: hasPassword, sameViewer: same, clock: { clock.date }), clock)
    }

    private func body(_ index: Int) -> String { String(decoding: StubProtocol.requests[index].httpBody ?? Data(), as: UTF8.self) }

    @Test @MainActor func aCorrectCurrentPasswordGrantsTheProofAndOpensNewPasswordWithoutAnySmsCode() async throws {
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON)]))
        let (engine, _) = stepEngine(client())
        #expect(!engine.canVerifyPassword)
        engine.currentPassword = "old-password"
        #expect(engine.canVerifyPassword && engine.step == .verify)
        let event = await engine.verifyPassword()
        #expect(event == nil && engine.step == .newPassword && engine.currentPassword.isEmpty && engine.failure == nil)
        #expect(StubProtocol.requests.count == 1 && body(0).contains(#""currentPassword":"old-password""#))
        #expect(StubProtocol.requests[0].url?.lastPathComponent == "account.passwordProof")
    }

    @Test @MainActor func aWrongPasswordStaysOnVerifyShowsTheApprovedLineAndNeverOpensNewPassword() async throws {
        let (status, json) = Self.refusal(400, "bad_request", "wrong_password", #","field":"currentPassword","attemptsLeft":4"#)
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (status, json)]))
        let (engine, _) = stepEngine(client())
        engine.currentPassword = "bad"
        _ = await engine.verifyPassword()
        #expect(engine.step == .verify && engine.failure == .wrongPassword(attemptsLeft: 4) && engine.failureLine == "That password didn’t match.")
        engine.newPassword = "abcdefgh"
        engine.confirmPassword = "abcdefgh"
        #expect(!engine.canSave, "no step-up proof, so New password cannot be submitted")
        let count = StubProtocol.requests.count
        _ = await engine.save()
        #expect(StubProtocol.requests.count == count, "nothing is sent without a proof")
    }

    @Test @MainActor func theTextMeACodeFallbackSendsCodesCountsDownToTheServerResendTimeAndEnablesResendAtZero() async throws {
        StubProtocol.reset(Self.routeStep(["account.passwordCodeSend": (200, Self.sentJSON)]))
        let clock = StepClock(Self.t0)
        let (engine, _) = stepEngine(client(), clock: clock)
        #expect(engine.canSendCode && engine.resendWait == 0)
        _ = await engine.sendCode()
        #expect(engine.step == .code && engine.phoneText == "(415) 555-0111" && engine.resendWait == 30 && engine.resendLabel == "Resend in 0:30" && !engine.canSendCode)
        clock.set(Self.t0.addingTimeInterval(21))
        #expect(engine.resendWait == 9 && engine.resendLabel == "Resend in 0:09")
        clock.set(Self.t0.addingTimeInterval(30))
        #expect(engine.resendWait == 0 && engine.resendLabel == "Resend code" && engine.canSendCode)
        let count = StubProtocol.requests.count
        _ = await engine.sendCode()
        #expect(StubProtocol.requests.count == count + 1)
        #expect(body(0) == "{}")
    }

    @Test @MainActor func aCorrectCodeGrantsTheProofAndAWrongOrExpiredCodeKeepsTheCodePage() async throws {
        StubProtocol.reset(Self.routeStep(["account.passwordCodeSend": (200, Self.sentJSON), "account.passwordCodeVerify": Self.refusal(400, "bad_request", "code_wrong", #","field":"code","attemptsLeft":4"#)]))
        let (engine, _) = stepEngine(client(), hasPassword: false)
        _ = await engine.sendCode()
        engine.code = "123456"
        #expect(engine.canVerifyCode)
        _ = await engine.verifyCode()
        #expect(engine.step == .code && engine.code.isEmpty && engine.failure == .codeWrong(attemptsLeft: 4) && engine.failureLine == "That code didn’t match. Check it and try again.")
        #expect(body(1).contains(#""code":"123456""#))
        StubProtocol.reset(Self.routeStep(["account.passwordCodeVerify": Self.refusal(400, "bad_request", "code_expired")]))
        engine.code = "654321"
        _ = await engine.verifyCode()
        #expect(engine.step == .code && engine.failureLine == "That code expired. Request a new code.")
        StubProtocol.reset(Self.routeStep(["account.passwordCodeVerify": (200, Self.proofJSON)]))
        engine.code = "111111"
        _ = await engine.verifyCode()
        #expect(engine.step == .newPassword && engine.code.isEmpty && engine.sent == nil)
    }

    @Test @MainActor func savingSendsTheProofAndTheNewPasswordOnlyAndCompletesOnce() async throws {
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON), "account.changePassword": (200, Self.changedJSON)]))
        let (engine, _) = stepEngine(client())
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        engine.newPassword = "a-long-password"
        engine.confirmPassword = "a-long-password"
        let event = await engine.save()
        #expect(event == .completed(PasswordChanged(changed: true, signedOutOtherDevices: 2)) && engine.finished)
        let sent = body(1)
        #expect(StubProtocol.requests[1].url?.lastPathComponent == "account.changePassword" && sent.contains(#""proof":"pwp_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOP""#) && sent.contains(#""password":"a-long-password""#) && !sent.contains("currentPassword"))
        #expect(engine.currentPassword.isEmpty && engine.newPassword.isEmpty && engine.confirmPassword.isEmpty)
        let count = StubProtocol.requests.count
        let again = await engine.save()
        #expect(again == nil && StubProtocol.requests.count == count, "a finished flow never submits again")
    }

    @Test @MainActor func aWeakOrMismatchedPasswordSendsNothingAndAServerWeakRefusalKeepsTheProof() async throws {
        let (status, json) = Self.refusal(400, "bad_request", "weak_password", #","field":"password""#)
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON), "account.changePassword": (status, json)]))
        let (engine, _) = stepEngine(client())
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        engine.newPassword = "short"
        engine.confirmPassword = "short"
        _ = await engine.save()
        #expect(engine.failure == .weakPassword && engine.failureLine == "Use at least 8 characters." && StubProtocol.requests.count == 1)
        engine.newPassword = "longenough"
        engine.confirmPassword = "different1"
        _ = await engine.save()
        #expect(engine.failure == .mismatch && StubProtocol.requests.count == 1)
        engine.confirmPassword = "longenough"
        _ = await engine.save()
        #expect(StubProtocol.requests.count == 2 && engine.step == .newPassword && engine.failure == .weakPassword, "the server weak refusal does not consume the proof, so New password stays")
    }

    @Test @MainActor func anExpiredOrUsedProofSendsTheUserBackToVerifyAndAnUncertainSaveIsNeverReplayed() async throws {
        let (status, json) = Self.refusal(403, "forbidden", "proof_expired")
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON), "account.changePassword": (status, json)]))
        let (engine, _) = stepEngine(client())
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        engine.newPassword = "longenough"
        engine.confirmPassword = "longenough"
        _ = await engine.save()
        #expect(engine.step == .verify && engine.failure == .proofExpired && engine.failureLine == "Verify it’s you again to continue." && engine.newPassword.isEmpty)
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON), "account.changePassword": (500, #"{"error":{"code":"internal","message":"m"}}"#)]))
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        engine.newPassword = "longenough"
        engine.confirmPassword = "longenough"
        _ = await engine.save()
        #expect(engine.step == .verify && engine.failure == .unconfirmed && engine.failureLine == "We couldn’t confirm the change. Verify again to be sure.")
        let count = StubProtocol.requests.count
        _ = await engine.save()
        #expect(StubProtocol.requests.count == count, "no replay after an uncertain save: the proof is gone")
    }

    @Test @MainActor func anAmbiguousSaveSubmitsExactlyOnceEvenWhenASecondSubmitWouldSucceed() async throws {
        let lock = NSLock()
        nonisolated(unsafe) var saves = 0
        StubProtocol.reset { request in
            let name = request.url?.lastPathComponent ?? ""
            if name == "account.changePassword" {
                let n = lock.withLock { saves += 1; return saves }
                return n == 1 ? (500, Data(#"{"error":{"code":"internal","message":"m"}}"#.utf8)) : (200, Data(Self.changedJSON.utf8))
            }
            return (200, Data(Self.proofJSON.utf8))
        }
        let (engine, _) = stepEngine(client())
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        engine.newPassword = "longenough"
        engine.confirmPassword = "longenough"
        let event = await engine.save()
        #expect(event == nil && engine.step == .verify && engine.failure == .unconfirmed && !engine.finished)
        #expect(StubProtocol.requests.map { $0.url?.lastPathComponent ?? "" } == ["account.passwordProof", "account.changePassword"], "one proof and exactly one submit")
        _ = await engine.save()
        #expect(StubProtocol.requests.count == 2 && !engine.canSave, "the proof is discarded and nothing is resent")
    }

    @Test @MainActor func theSetupGateIsATypedRefusalOnAllFourCommandsAndNeverOpensAnotherStep() async throws {
        let gate = Self.refusal(403, "forbidden", "setup_required")
        StubProtocol.reset(Self.routeStep(["account.passwordProof": gate, "account.passwordCodeSend": gate]))
        let (engine, _) = stepEngine(client())
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        #expect(engine.step == .verify && engine.failure == .setupRequired && engine.failureLine == "server words")
        _ = await engine.sendCode()
        #expect(engine.step == .verify && engine.failure == .setupRequired && engine.sent == nil)
        #expect(PasswordStepUp.line(for: .setupRequired, message: nil, now: Self.t0) == "Finish setting up your account to continue.")
        #expect(PasswordStepUp.failure(of: APIError(code: "forbidden", message: "m", status: 403, details: .object(["reason": .string("setup_required")]))) == .setupRequired)
        #expect(PasswordStepUp.failure(of: APIError(code: "bad_request", message: "m", status: 400, details: .object(["reason": .string("setup_required")]))) == .unknown)
    }

    @Test @MainActor func aProofThatExpiredOnTheClockIsNeverSent() async throws {
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON), "account.changePassword": (200, Self.changedJSON)]))
        let clock = StepClock(Self.t0)
        let (engine, _) = stepEngine(client(), clock: clock)
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        clock.set(Self.t0.addingTimeInterval(601))
        engine.newPassword = "longenough"
        engine.confirmPassword = "longenough"
        _ = await engine.save()
        #expect(engine.step == .verify && engine.failure == .proofExpired && StubProtocol.requests.count == 1)
    }

    @Test @MainActor func backFromNewPasswordDiscardsTheProofAndBackFromCodeKeepsTheCooldown() async throws {
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON), "account.passwordCodeSend": (200, Self.sentJSON)]))
        let clock = StepClock(Self.t0)
        let (engine, _) = stepEngine(client(), clock: clock)
        _ = await engine.sendCode()
        engine.back()
        #expect(engine.step == .verify && engine.resendWait == 30 && !engine.canSendCode, "leaving the code page does not reset the server cooldown")
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        engine.back()
        #expect(engine.step == .verify && !engine.canSave)
        engine.newPassword = "longenough"
        engine.confirmPassword = "longenough"
        let count = StubProtocol.requests.count
        _ = await engine.save()
        #expect(StubProtocol.requests.count == count)
    }

    @Test @MainActor func aRateLimitCountsDownAndAnUnauthorizedAnswerIsHandedToTheCaller() async throws {
        StubProtocol.reset(Self.routeStep(["account.passwordCodeSend": Self.refusal(429, "rate_limited", "rate_limited", #","retryAt":"2027-01-15T08:00:45.000Z""#)]))
        let clock = StepClock(Self.t0)
        let (engine, _) = stepEngine(client(), clock: clock)
        _ = await engine.sendCode()
        #expect(engine.failureLine == "Try again later · 0:45" && engine.resendWait == 45 && !engine.canSendCode)
        clock.set(Self.t0.addingTimeInterval(45))
        #expect(engine.failureLine == nil && engine.canSendCode)
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (401, #"{"error":{"code":"unauthorized","message":"Please sign in."}}"#)]))
        engine.currentPassword = "old"
        let event = await engine.verifyPassword()
        if case .unauthorized? = event {} else { Issue.record("a 401 must be handed to the caller") }
    }

    @Test @MainActor func aViewerChangeStopsTheRequestAndScrubsEverything() async throws {
        final class Viewer: @unchecked Sendable { nonisolated(unsafe) var current = true }
        let viewer = Viewer()
        StubProtocol.reset(Self.routeStep(["account.passwordProof": (200, Self.proofJSON)]))
        let (engine, _) = stepEngine(client(), same: { viewer.current })
        engine.currentPassword = "old"
        viewer.current = false
        _ = await engine.verifyPassword()
        #expect(engine.departed && engine.currentPassword.isEmpty && StubProtocol.requests.isEmpty, "nothing is sent for another viewer")
    }

    @Test func theFailureMapHonoursOnlyTheContractStatusAndCodeForEachReason() {
        func error(_ status: Int, _ code: String, _ reason: String) -> APIError {
            APIError(code: code, message: "m", status: status, details: .object(["reason": .string(reason)]))
        }
        #expect(PasswordStepUp.failure(of: APIError(code: "unauthorized", message: "m", status: 401)) == .unauthorized)
        #expect(PasswordStepUp.failure(of: APIError(code: "internal", message: "m", status: 500)) == .unknown)
        #expect(PasswordStepUp.failure(of: error(400, "forbidden", "wrong_password")) == .unknown, "a reason is honoured only with its contract status and code")
        #expect(PasswordStepUp.failure(of: error(400, "bad_request", "wrong_password")) == .wrongPassword(attemptsLeft: nil))
        #expect(PasswordStepUp.failure(of: error(403, "forbidden", "proof_invalid")) == .proofInvalid && PasswordStepUp.failure(of: error(403, "forbidden", "proof_expired")) == .proofExpired)
        #expect(PasswordStepUp.failure(of: error(429, "rate_limited", "code_locked")) == .locked(retryAt: nil) && PasswordStepUp.failure(of: error(503, "unavailable", "auth_unavailable")) == .unavailable(retryAt: nil))
        #expect(PasswordStepUp.failure(of: error(400, "bad_request", "common_password")) == .commonPassword && PasswordStepUp.failure(of: error(400, "bad_request", "made_up")) == .unknown)
        #expect(PasswordStepUp.waitSeconds(until: nil, now: Self.t0) == 0 && PasswordStepUp.clock(75) == "1:15" && PasswordStepUp.clock(9) == "0:09")
    }

    private static let recordedFixtureDirectory: URL = {
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] { return URL(fileURLWithPath: override, isDirectory: true) }
        return URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures", isDirectory: true)
    }()

    static func recordedPasswordFixture(_ name: String) -> Data? { try? Data(contentsOf: recordedFixtureDirectory.appendingPathComponent(name)) }
    static var recordedPasswordFixturesPresent: Bool { recordedPasswordFixture("account.passwordProof.player.json") != nil && recordedPasswordFixture("account.changePassword.player.json") != nil }

    @Test(.enabled(if: APIClientTests.recordedPasswordFixturesPresent)) @MainActor func theEngineHandlesTheRecordedAnswersEndToEnd() async throws {
        let table: [String: (Int, String)] = [
            "account.passwordProof": (200, String(decoding: try #require(APIClientTests.recordedPasswordFixture("account.passwordProof.player.json")), as: UTF8.self)),
            "account.changePassword": (200, String(decoding: try #require(APIClientTests.recordedPasswordFixture("account.changePassword.player.json")), as: UTF8.self)),
        ]
        StubProtocol.reset { request in
            let name = request.url?.lastPathComponent ?? ""
            if let (status, body) = table[name] { return (status, Data(body.utf8)) }
            return (500, Data(#"{"error":{"code":"internal","message":"m"}}"#.utf8))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        let api = APIClient(baseURL: URL(string: "http://localhost:3100")!, session: APIClient.makeSession(configuration: configuration), token: { "tok_123" })
        let proof: PasswordProof = try APIClient.decode(try #require(APIClientTests.recordedPasswordFixture("account.passwordProof.player.json")), status: 200, label: "proof")
        let expires = proof.expiresAt
        let engine = PasswordStepUpEngine(api: api, hasPassword: true, clock: { expires.addingTimeInterval(-60) })
        engine.currentPassword = "old-password"
        _ = await engine.verifyPassword()
        #expect(engine.step == .newPassword)
        engine.newPassword = "a-long-password"
        engine.confirmPassword = "a-long-password"
        let event = await engine.save()
        #expect(event == .completed(PasswordChanged(changed: true, signedOutOtherDevices: 0)))
    }

    @Test @MainActor func aCommonPasswordRefusalThenAViewerDriftStillCompletesTheRetry() async throws {
        final class Flow: @unchecked Sendable { nonisolated(unsafe) var saves = 0; nonisolated(unsafe) var viewing = true }
        let flow = Flow()
        let (status, json) = Self.refusal(400, "bad_request", "common_password", #","field":"password""#)
        StubProtocol.reset { request in
            let name = request.url?.lastPathComponent ?? ""
            if name == "account.passwordProof" { return (200, Data(Self.proofJSON.utf8)) }
            if name == "account.changePassword" {
                flow.saves += 1
                if flow.saves == 1 { return (status, Data(json.utf8)) }
                return (200, Data(Self.changedJSON.utf8))
            }
            return (500, Data(#"{"error":{"code":"internal","message":"m"}}"#.utf8))
        }
        let (engine, _) = stepEngine(client(), same: { flow.viewing })
        engine.currentPassword = "old"
        _ = await engine.verifyPassword()
        engine.newPassword = "password"
        engine.confirmPassword = "password"
        #expect(await engine.save() == nil && engine.failure == .commonPassword && engine.step == .newPassword)
        engine.newPassword = "a-long-password"
        engine.confirmPassword = "a-long-password"
        flow.viewing = false
        let event = await engine.save()
        #expect(event == .completed(PasswordChanged(changed: true, signedOutOtherDevices: 2)) && engine.finished && engine.departed)
        #expect(engine.newPassword.isEmpty && engine.confirmPassword.isEmpty && flow.saves == 2)
    }
}
