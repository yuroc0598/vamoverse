import Foundation
import Testing
@testable import VamoKit

struct SignInFlowTests {
    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    private static func sent(resend: TimeInterval = 30, text: String? = "+1 (415) 555-0101") -> PhoneCodeSent {
        PhoneCodeSent(phone: "+14155550101", phoneText: text, expiresAt: now.addingTimeInterval(600), resendAt: now.addingTimeInterval(resend), attemptsLeft: 5)
    }

    private static func error(_ reason: String, status: Int = 400, details: [String: JSONValue] = [:]) -> APIError {
        var all = details
        all["reason"] = .string(reason)
        return APIError(code: reason, message: "server text", status: status, details: .object(all))
    }

    private static func signedIn(next: String? = "setup") -> AuthSignedIn {
        try! VamoJSON.decoder().decode(AuthSignedIn.self, from: Data(#"{"session":{"token":"t","refreshToken":null,"expiresAt":null},"next":"\#(next ?? "done")"}"#.utf8))
    }

    private static func atCode(_ intent: SignInFlow.Intent = .code) -> (SignInFlow, SignInFlow.Ticket) {
        var flow = SignInFlow(phone: "(415) 555-0101", intent: intent)
        let ticket = flow.beginSend()!
        flow.finishSend(ticket, .success(sent()))
        return (flow, ticket)
    }

    @Test func theLoginPageNeedsBothFieldsAndNeverAsksForAVerifier() {
        var flow = SignInFlow()
        #expect(flow.intent == .login && flow.step == .phone && flow.intent.wire == nil)
        let __h1 = flow.beginLogin(passwordFilled: true); #expect(!flow.canLogin(passwordFilled: true) && __h1 == nil)
        flow.setPhone("(415) 555-0101")
        let __h2 = flow.beginLogin(passwordFilled: false); #expect(!flow.canLogin(passwordFilled: false) && __h2 == nil && !flow.canSend)
        let ticket = flow.beginLogin(passwordFilled: true)
        #expect(ticket?.kind == .login && ticket?.phone == "(415) 555-0101")
        let __h3 = flow.beginLogin(passwordFilled: true); #expect(__h3 == nil, "one login request at a time")
    }

    @Test func aBadPairIsTheNeutralMismatchAndFocusesPasswordWhileOtherFailuresUseMappedCopy() {
        var flow = SignInFlow(phone: "(415) 555-0101")
        var ticket = flow.beginLogin(passwordFilled: true)!
        let __h4 = flow.finishLogin(ticket, .failure(Self.error("wrong_password"))); #expect(__h4 == nil)
        #expect(flow.message == "That number and password don’t match." && flow.focus == .password && flow.busy == nil)
        ticket = flow.beginLogin(passwordFilled: true)!
        _ = flow.finishLogin(ticket, .failure(Self.error("rate_limited", status: 429)))
        #expect(flow.message == "Too many tries. Please wait a bit and try again." && flow.focus == .error)
        ticket = flow.beginLogin(passwordFilled: true)!
        _ = flow.finishLogin(ticket, .failure(APIError(code: "x", message: "raw server sentence", status: 500)))
        #expect(flow.message == "Couldn’t continue. Try again." && !(flow.message ?? "").contains("raw"))
    }

    @Test func aLoginResultAfterTheFlowMovedOnIsIgnored() {
        var flow = SignInFlow(phone: "(415) 555-0101")
        let ticket = flow.beginLogin(passwordFilled: true)!
        flow.go(.signUp)
        let __h5 = flow.finishLogin(ticket, .success(Self.signedIn())); #expect(__h5 == nil, "a stale success is never returned for the session")
        #expect(flow.intent == .signUp && flow.step == .phone && flow.busy == nil)
    }

    @Test func eachIntentUsesItsOwnWireValueAndKeepsThePhoneAcrossSwitches() {
        var flow = SignInFlow(phone: "(415) 555-0101")
        for (intent, wire) in [(SignInFlow.Intent.code, "signIn"), (.signUp, "signUp"), (.reset, "resetPassword")] {
            flow.go(intent)
            #expect(flow.intent.wire == wire && flow.phone == "(415) 555-0101" && flow.step == .phone && flow.code.isEmpty && flow.focus == .phone)
            let ticket = flow.beginSend()
            #expect(ticket?.intent == intent && ticket?.kind == .send)
            flow.go(.login)
        }
        #expect(flow.phone == "(415) 555-0101")
    }

    @Test func sendingMovesToTheCodeStepFocusesTheCodeAndClearsStaleDigits() {
        var flow = SignInFlow(phone: "(415) 555-0101", intent: .code)
        let ticket = flow.beginSend()!
        let __h6 = flow.beginSend(); #expect(__h6 == nil && flow.isBusy)
        let __h7 = flow.finishSend(ticket, .success(Self.sent())); #expect(__h7)
        #expect(flow.step == .code(Self.sent()) && flow.focus == .code && flow.code.isEmpty && flow.notice == nil)
        flow.setCode("12a3 456789")
        #expect(flow.code == "123456", "digits only, at most six")
        let ready = flow.canVerify
        let __h8 = flow.beginVerify(); #expect(ready && __h8?.code == "123456")
    }

    @Test func theCodeSubtitleShowsTheFormattedChallengeDestinationWithoutARepeatedDomesticPrefix() {
        #expect(SignInCopy.destination(Self.sent()) == "(415) 555-0101")
        #expect(SignInCopy.sentTo(SignInCopy.destination(Self.sent())) == "We texted a code to (415) 555-0101")
        #expect(SignInCopy.destination(Self.sent(text: "+44 20 7946 0958")) == "+44 20 7946 0958")
        #expect(SignInCopy.destination(Self.sent(text: nil)) == "+14155550101")
    }

    @Test func resendIsGatedByTheServerTimeShowsAMinuteSecondCountdownAndAnnouncesCodeSent() {
        var (flow, _) = Self.atCode()
        let __h9 = flow.beginResend(now: Self.now); #expect(flow.resendWait(now: Self.now) == 30 && !flow.canResend(now: Self.now) && __h9 == nil)
        #expect(flow.resendWait(now: Self.now.addingTimeInterval(29.2)) == 1)
        let later = Self.now.addingTimeInterval(31)
        #expect(flow.canResend(now: later))
        let ticket = flow.beginResend(now: later)!
        flow.setCode("123456")
        flow.finishSend(ticket, .success(Self.sent(resend: 61)))
        #expect(flow.code.isEmpty && flow.notice == "Code sent." && flow.focus == .code)
        #expect(SignInCopy.resendIn(30) == "Resend in 0:30" && SignInCopy.resendIn(5) == "Resend in 0:05" && SignInCopy.resendIn(75) == "Resend in 1:15")
        #expect(SignInCopy.tryAgainIn(1) == "Try again in 1 second." && SignInCopy.tryAgainIn(2) == "Try again in 2 seconds.")
    }

    @Test func aTooSoonAnswerAdoptsTheServerTimeAndALimitHoldsResendUntilRetryAt() {
        var (flow, _) = Self.atCode()
        let later = Self.now.addingTimeInterval(31)
        var ticket = flow.beginResend(now: later)!
        let iso = "2027-01-15T08:01:30Z"
        flow.finishSend(ticket, .failure(Self.error("resend_too_soon", status: 429, details: ["resendAt": .string(iso)])))
        #expect(flow.step != .phone && flow.message == nil && flow.focus == .resend)
        if case .code(let adopted) = flow.step { #expect(adopted.resendAt == VamoJSON.parseDate(iso)) } else { Issue.record("left the code step") }
        let held = VamoJSON.parseDate(iso)!.addingTimeInterval(3600)
        ticket = flow.beginResend(now: held.addingTimeInterval(-1))!
        flow.finishSend(ticket, .failure(Self.error("rate_limited", status: 429, details: ["retryAt": .string("2027-01-15T09:01:30Z")])))
        #expect(flow.message == "Too many tries. Please wait a bit and try again." && flow.holdUntil == held && !flow.canResend(now: held.addingTimeInterval(-1)))
    }

    @Test func aWrongCodeStaysOnTheCodeStepAndFocusesIt() {
        var (flow, _) = Self.atCode()
        flow.setCode("111111")
        let ticket = flow.beginVerify()!
        let __h10 = flow.finishVerify(ticket, .failure(Self.error("code_wrong", details: ["attemptsLeft": .number(4)])), now: Self.now); #expect(__h10 == nil)
        #expect(flow.message == "That code isn’t right." && flow.code.isEmpty && flow.focus == .code && flow.canResend(now: Self.now.addingTimeInterval(31)) && flow.step == .code(Self.sent()))
        flow.setCode("222222")
        #expect(flow.canVerify, "a new code can be tried on the same challenge")
    }

    @Test func aMissingExpiredOrExhaustedChallengeOffersResendAndLocksTheDigitsOut() {
        for reason in ["no_code", "code_expired", "too_many_attempts"] {
            var (flow, _) = Self.atCode()
            flow.setCode("111111")
            let ticket = flow.beginVerify()!
            _ = flow.finishVerify(ticket, .failure(Self.error(reason)), now: Self.now.addingTimeInterval(31))
            #expect(!flow.codeUsable && flow.focus == .resend && flow.message == SignInCopy.reasons[reason], "\(reason)")
            flow.setCode("222222")
            #expect(!flow.canVerify, "\(reason): the old challenge is not retried")
            #expect(flow.canResend(now: Self.now.addingTimeInterval(31)))
        }
    }

    @Test func aLockedNumberHoldsResendUntilTheServerRetryTime() {
        var (flow, _) = Self.atCode()
        flow.setCode("111111")
        let ticket = flow.beginVerify()!
        _ = flow.finishVerify(ticket, .failure(Self.error("code_locked", status: 429, details: ["retryAt": .string("2027-01-16T08:00:00Z")])), now: Self.now)
        #expect(flow.message == "Too many wrong codes for this number. Try again tomorrow." && flow.holdUntil == VamoJSON.parseDate("2027-01-16T08:00:00Z") && !flow.codeUsable && flow.focus == .error)
    }

    @Test func aSignInVerifyReturnsAnOrdinarySessionAndAResetVerifyIsMarkedAsResetting() {
        for (intent, resetting) in [(SignInFlow.Intent.code, false), (.reset, true)] {
            var (flow, _) = Self.atCode(intent)
            flow.setCode("123456")
            let ticket = flow.beginVerify()!
            let verified = SignInFlow.Verified.session(Self.signedIn(), resetting: resetting)
            let __h11 = flow.finishVerify(ticket, .success(verified), now: Self.now); #expect(__h11 == verified)
            #expect(flow.code.isEmpty && flow.message == nil)
        }
    }

    @Test func aSignUpVerifyCreatesNoSessionAndOnlyOpensTheNameAndPasswordStep() {
        var (flow, _) = Self.atCode(.signUp)
        flow.setCode("123456")
        let ticket = flow.beginVerify()!
        let token = SignUpToken(completionToken: "tok", expiresAt: Self.now.addingTimeInterval(600))
        let __h12 = flow.finishVerify(ticket, .success(.token(token)), now: Self.now); #expect(__h12 == nil, "nothing for the session store")
        #expect(flow.step == .details(token) && flow.focus == .name && flow.code.isEmpty)
        let __h13 = flow.beginComplete(nameFilled: true, passwordFilled: false, now: Self.now); #expect(__h13 == nil)
        let __h14 = flow.beginComplete(nameFilled: false, passwordFilled: true, now: Self.now); #expect(__h14 == nil)
        let create = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)
        #expect(create?.kind == .complete && create?.token == token)
        let __h15 = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now); #expect(__h15 == nil, "one create per tap")
    }

    @Test func aFastClockStillSubmitsCreateAccount() {
        var (flow, _) = Self.atCode(.signUp)
        flow.setCode("123456")
        let ticket = flow.beginVerify()!
        let token = SignUpToken(completionToken: "tok", expiresAt: Self.now.addingTimeInterval(600))
        _ = flow.finishVerify(ticket, .success(.token(token)), now: Self.now)
        let create = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now.addingTimeInterval(21 * 24 * 3600))
        #expect(create?.kind == .complete && create?.token == token)
        #expect(flow.step == .details(token), "the server judges the token's age, never the phone clock")
    }

    @Test func createAccountOutcomesStayTypedAndNeverLeakAccountExistence() {
        func detailed(_ failure: APIError?) -> (SignInFlow, SignInFlow.Ticket) {
            var (flow, _) = Self.atCode(.signUp)
            flow.setCode("123456")
            let verify = flow.beginVerify()!
            _ = flow.finishVerify(verify, .success(.token(SignUpToken(completionToken: "tok", expiresAt: Self.now.addingTimeInterval(600)))), now: Self.now)
            let create = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)!
            return (flow, create)
        }
        var (flow, ticket) = detailed(nil)
        let __h17 = flow.finishComplete(ticket, .success(Self.signedIn())); #expect(__h17 != nil)
        (flow, ticket) = detailed(nil)
        _ = flow.finishComplete(ticket, .failure(Self.error("weak_password", details: ["field": .string("password")])))
        #expect(flow.step != .phone && flow.focus == .newPassword && flow.busy == nil)
        (flow, ticket) = detailed(nil)
        _ = flow.finishComplete(ticket, .failure(Self.error("sign_up_unavailable", status: 409)))
        #expect(flow.intent == .login && flow.step == .phone && flow.notice == SignInCopy.startAgain && flow.message == nil)
        (flow, ticket) = detailed(nil)
        _ = flow.finishComplete(ticket, .failure(Self.error("code_expired")))
        #expect(flow.step == .phone && flow.message == SignInCopy.expired)
        (flow, ticket) = detailed(nil)
        _ = flow.finishComplete(ticket, .failure(APIError(code: "x", message: "displayName: Enter a name.", status: 400, details: .object(["field": .string("displayName")]))))
        #expect(flow.focus == .name && flow.message == "Enter a name.")
    }

    @Test func anAttemptThatEndedWithoutAnAnswerIsTreatedAsPossiblyDone() {
        for status in [0, 200, 204, 500, 502, 503] { #expect(APIError(code: "x", message: "", status: status).endedWithoutAnAnswer, "\(status)") }
        for status in [400, 401, 403, 404, 409, 429] { #expect(!APIError(code: "x", message: "", status: status).endedWithoutAnAnswer, "\(status)") }
        #expect(SignInCopy.resetUnconfirmed == "We couldn’t confirm the change. Sign in with your new password, or ask for a new code if that doesn’t work.")
        #expect(SignInCopy.signUpMayExist == "If your account was created, sign in with your number and the password you chose.")
    }

    @Test func aSignUpConflictAfterALostAnswerSaysTheAccountMayAlreadyExist() {
        func completing(_ failures: [APIError]) -> SignInFlow {
            var (flow, _) = Self.atCode(.signUp)
            flow.setCode("123456")
            let verify = flow.beginVerify()!
            _ = flow.finishVerify(verify, .success(.token(SignUpToken(completionToken: "tok", expiresAt: Self.now.addingTimeInterval(600)))), now: Self.now)
            for failure in failures {
                let ticket = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now)!
                _ = flow.finishComplete(ticket, .failure(failure))
            }
            return flow
        }
        let conflict = Self.error("sign_up_unavailable", status: 409)
        let lost = APIError(code: "network", message: "", status: 0)
        var flow = completing([lost])
        #expect(flow.unansweredToken != nil && flow.step != .phone && flow.message == "Couldn’t continue. Try again.")
        flow = completing([conflict])
        #expect(flow.intent == .login && flow.notice == SignInCopy.startAgain && flow.unansweredToken == nil)
        flow = completing([lost, conflict])
        #expect(flow.intent == .login && flow.notice == SignInCopy.signUpMayExist && flow.unansweredToken == nil)
        flow = completing([lost, Self.error("weak_password", details: ["field": .string("password")]), conflict])
        #expect(flow.intent == .login && flow.notice == SignInCopy.signUpMayExist, "a later validation answer describes only that attempt, not the earlier lost one")
        flow = completing([lost, Self.error("weak_password", details: ["field": .string("password")])])
        #expect(flow.unansweredToken != nil && flow.step != .phone && flow.focus == .newPassword, "the doubt survives a rejection of a later attempt")
        flow = completing([lost, Self.error("code_expired")])
        #expect(flow.intent == .login && flow.notice == SignInCopy.signUpMayExist && flow.message == nil, "an expired token after a lost attempt keeps the neutral guidance")
        flow = completing([Self.error("code_expired")])
        #expect(flow.intent == .signUp && flow.step == .phone && flow.message == SignInCopy.expired && flow.notice == nil, "an expired token with no lost attempt is just expired")
        flow = completing([lost])
        let retry = flow.beginComplete(nameFilled: true, passwordFilled: true, now: Self.now.addingTimeInterval(601))!
        _ = flow.finishComplete(retry, .failure(Self.error("code_expired")))
        #expect(flow.intent == .login && flow.notice == SignInCopy.signUpMayExist)
    }

    @Test func changeNumberAndSwitchingDropEveryInFlightResult() {
        var (flow, _) = Self.atCode()
        flow.setCode("123456")
        let ticket = flow.beginVerify()!
        flow.editNumber()
        #expect(flow.step == .phone && flow.phone == "(415) 555-0101" && flow.code.isEmpty && flow.focus == .phone && flow.busy == nil)
        let __h18 = flow.finishVerify(ticket, .success(.session(Self.signedIn(), resetting: false)), now: Self.now); #expect(__h18 == nil, "an abandoned verify never signs anyone in")
        let send = flow.beginSend()!
        flow.go(.login)
        let __h19 = flow.finishSend(send, .success(Self.sent())); #expect(!__h19 && flow.step == .phone && flow.intent == .login)
    }

    @Test func theCopyIsThePinnedWording() {
        #expect(SignInCopy.textCode == "Text me a sign-in code" && SignInCopy.verify == "Verify and continue" && SignInCopy.codeTitle == "Enter the code")
        #expect(SignInCopy.forgot == "Forgot password?" && SignInCopy.newHere == "New to Vamoverse?" && SignInCopy.haveAccount == "Have an account?")
        #expect(SignInCopy.createAccount == "Create account" && SignInCopy.setNewPassword == "Set new password" && SignInCopy.newPasswordTitle == "New password")
        for reason in ["invalid_phone", "phone_not_supported", "resend_too_soon", "rate_limited", "code_wrong", "code_expired", "too_many_attempts", "no_code", "code_locked", "auth_unavailable"] {
            #expect(SignInCopy.reasons[reason] != nil, "\(reason)")
        }
        #expect(SignInCopy.reasons["no_account"] == nil)
    }
}
