import Foundation
import Testing
@testable import VamoKit

struct ChangeMobileFlowTests {
    typealias T = ChangeMobileTests
    static let later = T.now.addingTimeInterval(31)

    private func atCode(allowResend: Bool = false, retry: Bool = false) -> ChangeMobileFlow {
        var flow = ChangeMobileFlow(allowResend: allowResend, allowRetryAfterReadback: retry)
        flow.setDraft("415 555 0100")
        let ticket = flow.beginStart(current: T.oldPhone, hasPassword: true, passwordFilled: true, now: T.now)!
        let applied = flow.finishStart(ticket, .success(T.sent()))
        #expect(applied)
        return flow
    }

    @Test func startNeedsANumberAndForAPasswordAccountAFilledPasswordAndNeverRunsTwice() {
        var flow = ChangeMobileFlow()
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now))
        flow.setDraft("415 555 0100")
        #expect(!flow.canStart(hasPassword: true, passwordFilled: false, now: T.now))
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: T.now) && flow.canStart(hasPassword: true, passwordFilled: true, now: T.now))
        let first = flow.beginStart(current: T.oldPhone, hasPassword: true, passwordFilled: true, now: T.now)
        #expect(first?.work == .start && flow.isBusy)
        let second = flow.beginStart(current: T.oldPhone, hasPassword: true, passwordFilled: true, now: T.now)
        #expect(second == nil)
    }

    @Test func theFlowHoldsNoCredentialAndNoCodeText() {
        let labels = Mirror(reflecting: ChangeMobileFlow()).children.compactMap(\.label)
        #expect(!labels.contains { $0.lowercased().contains("password") || $0 == "code" })
        #expect(Set(labels) == ["step", "draft", "failure", "holds", "working", "unconfirmed", "startedFrom", "startedUser", "submitted", "retryLeft", "allowResend", "allowRetryAfterReadback", "issued"])
    }

    @Test func aSuccessfulStartMovesToTheCodeStepKeepingTheDraftAndTheServerTimes() {
        let flow = atCode()
        #expect(flow.step == .code(T.sent()) && flow.draft == "415 555 0100" && flow.failure == nil && !flow.isBusy)
        #expect(flow.resendWait(now: T.now) == 30 && flow.resendWait(now: Self.later) == 0, "eligibility follows the server resendAt, no fixed client timer")
    }

    @Test func aStartFailureStaysOnTheNumberEntryWithTheTypedFailureAndKeepsTheDraft() {
        for failure in [ChangeMobileFailure.invalidPhone, .phoneNotSupported, .currentPasswordRequired, .wrongPassword(attemptsLeft: 2), .unavailable(retryAt: nil), .unknown, .reauthRequired, .unauthorized] {
            var flow = ChangeMobileFlow()
            flow.setDraft("415")
            let ticket = flow.beginStart(current: T.oldPhone, hasPassword: false, passwordFilled: false, now: T.now)!
            let applied = flow.finishStart(ticket, .failed(failure))
            #expect(applied)
            #expect(flow.step == .number && flow.failure == failure && flow.draft == "415" && !flow.isBusy, "\(failure)")
        }
    }

    @Test func rateLimitedAndResendTooSoonHoldTheStartUntilTheServerTime() {
        var flow = ChangeMobileFlow()
        flow.setDraft("415")
        let at = T.now.addingTimeInterval(120)
        let ticket = flow.beginStart(current: nil, hasPassword: false, passwordFilled: false, now: T.now)!
        flow.finishStart(ticket, .failed(.rateLimited(retryAt: at)))
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now) && flow.holdWait(for: .start, now: T.now) == 120)
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: at))
    }

    @Test func aStaleStartAnswerIsIgnoredAfterEditOrCancel() {
        var flow = ChangeMobileFlow()
        flow.setDraft("415")
        let ticket = flow.beginStart(current: nil, hasPassword: false, passwordFilled: false, now: T.now)!
        flow.reset()
        let applied = flow.finishStart(ticket, .success(T.sent()))
        #expect(!applied && flow.step == .number && flow.draft.isEmpty)
        var second = ChangeMobileFlow()
        second.setDraft("415")
        let late = second.beginStart(current: nil, hasPassword: false, passwordFilled: false, now: T.now)!
        second.edit()
        let appliedLate = second.finishStart(late, .success(T.sent()))
        #expect(!appliedLate && second.step == .number && second.draft == "415")
    }

    @Test func aSupersededAnswerChangesNothing() {
        var flow = ChangeMobileFlow()
        flow.setDraft("415")
        let ticket = flow.beginStart(current: nil, hasPassword: false, passwordFilled: false, now: T.now)!
        let applied = flow.finishStart(ticket, .failed(.superseded))
        #expect(!applied)
        #expect(flow.isBusy && flow.failure == nil, "the live ticket decides; a superseded answer is never rendered")
    }

    @Test func editNumberKeepsOnlyTheDraftAndDropsTheChallenge() {
        var flow = atCode()
        flow.edit()
        #expect(flow.step == .number && flow.draft == "415 555 0100" && flow.failure == nil && !flow.unconfirmed && flow.sent == nil)
    }

    @Test func cancelClearsEverythingIncludingTheDraft() {
        var flow = atCode()
        flow.reset()
        #expect(flow.step == .number && flow.draft.isEmpty && flow.failure == nil && flow.holdUntil == nil && flow.working == nil && !flow.unconfirmed && flow.startedFrom == nil && flow.retryLeft == 0, "the ticket counter is deliberately kept so no old answer can settle a new step")
    }

    @Test func verifyNeedsSixDigitsAndTheCodeIsNormalised() {
        let flow = atCode()
        #expect(ChangeMobileFlow.normalizeCode("12 34-56 78") == "123456")
        #expect(!flow.canVerify(code: "12345", now: T.now) && flow.canVerify(code: "123 456", now: T.now))
        #expect(!ChangeMobileFlow().canVerify(code: "123456", now: T.now))
    }

    @Test func aSuccessfulVerifyIsDoneAndNothingElseClaimsIt() {
        var flow = atCode()
        let ticket = flow.beginVerify(code: "123456", now: T.now)!
        let applied = flow.finishVerify(ticket, .success(T.verified()))
        #expect(applied)
        #expect(flow.step == .done(T.verified()) && flow.isDone && flow.failure == nil)
        flow.edit()
        #expect(flow.isDone, "a confirmed change cannot be edited away")
    }

    @Test func aWrongCodeStaysOnTheCodeStepWithTheServerAttemptsLeft() {
        var flow = atCode()
        let ticket = flow.beginVerify(code: "123456", now: T.now)!
        flow.finishVerify(ticket, .failed(.codeWrong(attemptsLeft: 3)))
        #expect(flow.sent?.attemptsLeft == 3 && flow.failure == .codeWrong(attemptsLeft: 3) && !flow.unconfirmed && flow.sent?.phone == T.newPhone)
        #expect(flow.canVerify(code: "654321", now: T.now))
    }

    @Test func theNewCodeAndRestartFailuresReturnToTheNumberEntryKeepingOnlyTheDraft() {
        for failure in [ChangeMobileFailure.tooManyAttempts, .codeExpired, .noCode, .reauthRequired, .phoneChanged, .invalidPhone] {
            var flow = atCode()
            let ticket = flow.beginVerify(code: "123456", now: T.now)!
            flow.finishVerify(ticket, .failed(failure))
            #expect(flow.step == .number && flow.failure == failure && flow.draft == "415 555 0100" && flow.sent == nil, "\(failure)")
        }
    }

    @Test func aLockedVerifyHoldsUntilTheServerRetryAt() {
        var flow = ChangeMobileFlow(allowResend: false)
        flow.setDraft("415 555 0100")
        flow.finishStart(flow.beginStart(current: T.oldPhone, hasPassword: true, passwordFilled: true, now: T.now)!, .success(PhoneCodeSent(phone: T.newPhone, phoneText: nil, expiresAt: T.now.addingTimeInterval(7_200), resendAt: T.now.addingTimeInterval(30), attemptsLeft: 5)))
        let at = T.now.addingTimeInterval(3_600)
        let ticket = flow.beginVerify(code: "123456", now: T.now)!
        flow.finishVerify(ticket, .failed(.locked(retryAt: at)))
        #expect(flow.step != .number && !flow.canVerify(code: "123456", now: T.now) && flow.canVerify(code: "123456", now: at))
    }

    @Test func anUnknownVerifyNeverClaimsSuccessOrRetriesAndOnlyAllowsTheReadBack() {
        var flow = atCode()
        let ticket = flow.beginVerify(code: "123456", now: T.now)!
        flow.finishVerify(ticket, .failed(.unknown))
        #expect(flow.unconfirmed && flow.failure == .unknown && !flow.isDone)
        #expect(!flow.canVerify(code: "123456", now: T.now), "no blind retry of a possibly applied change")
        let check = flow.beginCheck()
        #expect(!flow.canResend(now: Self.later) && check?.work == .check)
    }

    @Test func theReadBackClaimsSuccessOnlyWhenTheAccountNowHoldsThePendingNumber() {
        var flow = atCode()
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        let check = flow.beginCheck()!
        let applied = flow.finishCheck(check, refreshed: T.account(phone: T.newPhone))
        #expect(applied)
        guard case .done(let verified) = flow.step else { Issue.record("expected done"); return }
        #expect(verified.phone == T.newPhone && verified.actor.phone == T.newPhone && !flow.unconfirmed)
    }

    @Test func aFailedReadBackKeepsTheUnconfirmedStateAndCanBeRepeated() {
        var flow = atCode()
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        let check = flow.beginCheck()!
        flow.finishCheck(check, refreshed: nil)
        let again = flow.beginCheck()
        #expect(flow.unconfirmed && flow.failure == .unknown && !flow.isDone && again != nil)
    }

    @Test func aReadBackThatShowsTheOldNumberStaysProvisionalAndNeverRetriesUnlessEnabled() {
        var off = atCode()
        off.finishVerify(off.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        off.finishCheck(off.beginCheck()!, refreshed: T.account(phone: T.oldPhone))
        #expect(off.step == .number && off.failure == .notChanged && !off.unconfirmed && off.draft == "415 555 0100", "default: start again, no same-code retry")

        var on = atCode(retry: true)
        on.finishVerify(on.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        on.finishCheck(on.beginCheck()!, refreshed: T.account(phone: T.oldPhone))
        #expect(on.sent != nil && on.failure == .notChanged && on.retryLeft == 1)
        #expect(on.canVerify(code: "123456", now: T.now))
        let retry = on.beginVerify(code: "123456", now: T.now)!
        #expect(on.retryLeft == 0)
        on.finishVerify(retry, .failed(.unknown))
        #expect(on.unconfirmed && !on.canVerify(code: "123456", now: T.now), "at most one retry per uncertain episode")
    }

    @Test func aReadBackShowingAThirdNumberIsAnAccountChangeThatRestarts() {
        var flow = atCode()
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        flow.finishCheck(flow.beginCheck()!, refreshed: T.account(phone: "+14155550999"))
        #expect(flow.step == .number && flow.failure == .phoneChanged && !flow.isDone)
    }

    @Test func resendIsOffByDefaultAndWhenEnabledIsGatedByTheServerTimeAndReplacesThePendingChallenge() {
        var off = ChangeMobileFlow()
        off.setDraft("415 555 0100")
        let startTicket = off.beginStart(current: T.oldPhone, hasPassword: true, passwordFilled: true, now: T.now)!
        off.finishStart(startTicket, .success(T.sent()))
        #expect(!off.allowResend && !off.allowRetryAfterReadback && !off.canResend(now: Self.later))
        var on = atCode(allowResend: true)
        #expect(!on.canResend(now: T.now) && on.canResend(now: Self.later))
        let early = on.beginResend(now: T.now)
        #expect(early == nil)
        let ticket = on.beginResend(now: Self.later)!
        let fresh = PhoneCodeSent(phone: T.newPhone, phoneText: nil, expiresAt: Self.later.addingTimeInterval(600), resendAt: Self.later.addingTimeInterval(30), attemptsLeft: 5)
        let applied = on.finishResend(ticket, .success(fresh))
        #expect(applied && on.step == .code(fresh) && on.failure == nil)
    }

    @Test func resendFailuresFollowTheContract() {
        var tooSoon = atCode(allowResend: true)
        let at = Self.later.addingTimeInterval(10)
        tooSoon.finishResend(tooSoon.beginResend(now: Self.later)!, .failed(.resendTooSoon(resendAt: at)))
        #expect(tooSoon.sent?.resendAt == at && !tooSoon.canResend(now: Self.later) && tooSoon.canResend(now: at))
        for failure in [ChangeMobileFailure.codeExpired, .noCode, .reauthRequired] {
            var flow = atCode(allowResend: true)
            flow.finishResend(flow.beginResend(now: Self.later)!, .failed(failure))
            #expect(flow.step == .number && flow.failure == failure && flow.draft == "415 555 0100", "\(failure)")
        }
        var limited = atCode(allowResend: true)
        let until = Self.later.addingTimeInterval(300)
        limited.finishResend(limited.beginResend(now: Self.later)!, .failed(.rateLimited(retryAt: until)))
        #expect(limited.sent != nil && limited.holdWait(for: .resend, now: Self.later) == 300 && !limited.canResend(now: Self.later) && limited.canResend(now: until))
    }

    @Test func aStaleVerifyOrCheckAnswerIsIgnored() {
        var flow = atCode()
        let ticket = flow.beginVerify(code: "123456", now: T.now)!
        flow.reset()
        let staleApplied = flow.finishVerify(ticket, .success(T.verified()))
        #expect(!staleApplied && !flow.isDone)
        var other = atCode()
        let verify = other.beginVerify(code: "123456", now: T.now)!
        let wrongKind = other.finishCheck(verify, refreshed: T.account(phone: T.newPhone))
        #expect(!wrongKind, "a ticket only settles its own kind of work")
    }
}

extension ChangeMobileFlowTests {
    private func atCodeFor(user: String? = "u1", original: String? = T.oldPhone, number: String = "415 555 0100", sentPhone: String = T.newPhone, expiresIn: TimeInterval = 600) -> ChangeMobileFlow {
        var flow = ChangeMobileFlow(allowResend: true)
        flow.setDraft(number)
        let ticket = flow.beginStart(current: original, user: user, hasPassword: false, passwordFilled: false, now: T.now)!
        flow.finishStart(ticket, .success(PhoneCodeSent(phone: sentPhone, phoneText: nil, expiresAt: T.now.addingTimeInterval(expiresIn), resendAt: T.now.addingTimeInterval(30), attemptsLeft: 5)))
        return flow
    }

    @Test func aNeutralSameNumberStartThatTimesOutOnVerifyNeverReadsBackAsAChange() {
        var flow = atCodeFor(original: T.oldPhone, number: "415 555 0111", sentPhone: T.oldPhone)
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        flow.finishCheck(flow.beginCheck()!, refreshed: T.account(phone: T.oldPhone))
        #expect(!flow.isDone && flow.step == .number && flow.failure == .notChanged, "the read-back shows the unchanged original: no success")
    }

    @Test func aReadBackFromAnotherAccountOrASwitchedSessionClaimsNothing() {
        var flow = atCodeFor()
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        let other = try! VamoJSON.decoder().decode(Account.self, from: Data(#"{"userId":"someone-else","phone":"+14155550100","displayName":"Eve","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p2"}"#.utf8))
        flow.finishCheck(flow.beginCheck()!, refreshed: other)
        #expect(!flow.isDone && flow.unconfirmed && flow.failure == .unknown, "a different viewer's account never proves this change")
    }

    @Test func aRealObservedChangeOfTheSameAccountIsSuccessAndNumbersCompareByTheirNationalDigits() {
        var flow = atCodeFor()
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        flow.finishCheck(flow.beginCheck()!, refreshed: T.account(phone: "4155550100"))
        #expect(flow.isDone && ChangeMobileFlow.normalizedNumber("+1 (415) 555-0100") == "4155550100" && ChangeMobileFlow.normalizedNumber("415.555.0100") == "4155550100")
    }

    @Test func resendTooSoonAtStartBlocksOnlyTheSameNumberAndNeverAVerify() {
        var flow = ChangeMobileFlow(allowResend: true)
        flow.setDraft("415 555 0100")
        let until = T.now.addingTimeInterval(30)
        flow.finishStart(flow.beginStart(current: T.oldPhone, hasPassword: false, passwordFilled: false, now: T.now)!, .failed(.resendTooSoon(resendAt: until)))
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now))
        flow.setDraft("(415) 555-0100")
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "the same normalized number stays blocked")
        flow.setDraft("415 555 0199")
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "a different number is eligible")
        #expect(flow.holdWait(for: .verify, now: T.now) == 0)
    }

    @Test func rateLimitedAndUnavailableWaitsBlockStartAndResendForAnyNumberButNeverAVerify() {
        var flow = atCodeFor()
        let until = Self.later.addingTimeInterval(120)
        flow.finishResend(flow.beginResend(now: Self.later)!, .failed(.rateLimited(retryAt: until)))
        #expect(flow.holdWait(for: .resend, now: Self.later) == 120 && flow.holdWait(for: .start, now: Self.later) == 120 && flow.holdWait(for: .verify, now: Self.later) == 0)
        #expect(flow.canVerify(code: "123456", now: Self.later) && !flow.canResend(now: Self.later))
        flow.edit()
        flow.setDraft("415 555 0199")
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: Self.later), "blocks Start for every number")
        var unavailable = atCodeFor()
        unavailable.finishResend(unavailable.beginResend(now: Self.later)!, .failed(.unavailable(retryAt: until)))
        #expect(unavailable.holdWait(for: .verify, now: Self.later) == 0 && unavailable.holdWait(for: .resend, now: Self.later) == 120)
    }

    @Test func aCodeLockBlocksTheWholeFlowIncludingResendAndStart() {
        var flow = atCodeFor()
        let until = T.now.addingTimeInterval(3_600)
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.locked(retryAt: until)))
        #expect(flow.holdWait(for: .verify, now: T.now) == 3_600 && flow.holdWait(for: .resend, now: T.now) == 3_600 && flow.holdWait(for: .start, now: T.now) == 3_600)
        #expect(!flow.canVerify(code: "123456", now: T.now) && !flow.canResend(now: Self.later))
    }

    @Test func anExpiredChallengeEndsVerifyAndResendEvenWhenNoWaitIsLeftAndOnlyStartRemains() {
        var flow = atCodeFor(expiresIn: 100)
        let at = T.now.addingTimeInterval(100)
        #expect(flow.canVerify(code: "123456", now: T.now.addingTimeInterval(99)) && flow.isExpired(now: at))
        #expect(!flow.canVerify(code: "123456", now: at) && !flow.canResend(now: at))
        let moved = flow.expireIfDue(now: at)
        #expect(moved && flow.step == .number && flow.failure == .codeExpired && flow.draft == "415 555 0100")
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: at), "the existing Start path is eligible and nothing is sent")
    }

    @Test func aLockThatOutlastsTheChallengeKeepsGatingStartAfterExpiry() {
        var flow = atCodeFor(expiresIn: 100)
        let lockUntil = T.now.addingTimeInterval(3_600)
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.locked(retryAt: lockUntil)))
        let at = T.now.addingTimeInterval(100)
        flow.expireIfDue(now: at)
        #expect(flow.step == .number && !flow.canStart(hasPassword: false, passwordFilled: false, now: at) && flow.holdWait(for: .start, now: at) == 3_500)
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: lockUntil))
    }

    @Test func anUnknownVerifyIsNeverExpiredAwayAndAnUnknownResendGoesBackThroughStart() {
        var flow = atCodeFor(expiresIn: 100)
        flow.finishVerify(flow.beginVerify(code: "123456", now: T.now)!, .failed(.unknown))
        let moved = flow.expireIfDue(now: T.now.addingTimeInterval(500))
        #expect(!moved && flow.unconfirmed && flow.sent != nil, "only the read-back can settle an unknown Verify")
        var resend = atCodeFor()
        resend.finishResend(resend.beginResend(now: Self.later)!, .failed(.unknown))
        #expect(resend.step == .number && resend.failure == .unknown && resend.draft == "415 555 0100" && !resend.unconfirmed)
    }

    @Test func aResendTooSoonRefusalIsBoundToTheSubmittedNumberEvenIfTheDraftChangedDuringTheRequest() {
        var flow = ChangeMobileFlow(allowResend: true)
        flow.setDraft("415 555 0100")
        let ticket = flow.beginStart(current: T.oldPhone, hasPassword: false, passwordFilled: false, now: T.now)!
        flow.setDraft("415 555 0199")
        let until = T.now.addingTimeInterval(30)
        flow.finishStart(ticket, .failed(.resendTooSoon(resendAt: until)))
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "the edited number was never refused")
        flow.setDraft("(415) 555-0100")
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "the submitted number stays gated")
    }

    @Test func backingOutOfTheCodeStepKeepsTheResendCooldownOfThatNumberOnly() {
        var flow = atCodeFor()
        flow.edit()
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "the same number is still gated by the sent resendAt")
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: Self.later))
        flow.setDraft("415 555 0199")
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "a different number is eligible")
        var expired = atCodeFor(expiresIn: 10)
        expired.expireIfDue(now: T.now.addingTimeInterval(10))
        #expect(expired.holdWait(for: .start, now: T.now.addingTimeInterval(10)) == 20, "expiry keeps the remaining resend cooldown of that number")
    }

    @Test func aCodeLockFromStartOrResendBlocksTheWholeFlowUntilTheSameRetryAt() {
        var start = ChangeMobileFlow(allowResend: true)
        start.setDraft("415 555 0100")
        let until = T.now.addingTimeInterval(7_200)
        start.finishStart(start.beginStart(current: nil, hasPassword: false, passwordFilled: false, now: T.now)!, .failed(.locked(retryAt: until)))
        #expect(start.holdWait(for: .start, now: T.now) == 7_200 && !start.canStart(hasPassword: false, passwordFilled: false, now: T.now))
        var resend = atCodeFor()
        resend.finishResend(resend.beginResend(now: Self.later)!, .failed(.locked(retryAt: until)))
        #expect(resend.holdWait(for: .resend, now: Self.later) > 0 && resend.holdWait(for: .verify, now: Self.later) > 0 && resend.holdWait(for: .start, now: Self.later) > 0)
    }

    private func sentFor(_ phone: String, resendIn: TimeInterval = 30) -> PhoneCodeSent {
        PhoneCodeSent(phone: phone, phoneText: nil, expiresAt: T.now.addingTimeInterval(600), resendAt: T.now.addingTimeInterval(resendIn), attemptsLeft: 5)
    }

    @Test func aSuccessfulStartForBKeepsAGatedAndBackingOutKeepsBothCooldownsEachOnlyForItsOwnNumber() {
        var flow = ChangeMobileFlow(allowResend: true)
        flow.setDraft("415 555 0100")
        let untilA = T.now.addingTimeInterval(120)
        flow.finishStart(flow.beginStart(current: T.oldPhone, hasPassword: false, passwordFilled: false, now: T.now)!, .failed(.resendTooSoon(resendAt: untilA)))
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "A is gated")
        flow.setDraft("415 555 0199")
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "B is allowed")
        flow.finishStart(flow.beginStart(current: T.oldPhone, hasPassword: false, passwordFilled: false, now: T.now)!, .success(sentFor("+14155550199", resendIn: 5)))
        #expect(flow.step == .code(sentFor("+14155550199", resendIn: 5)))
        #expect(flow.resendWait(now: T.now) == 5, "B's Resend is gated only by B's own resendAt, never by A's cooldown")
        flow.edit()
        flow.setDraft("415 555 0100")
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now) && flow.holdWait(for: .start, now: T.now) == 120, "A is still gated after B succeeded and the user backed out")
        flow.setDraft("415 555 0199")
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now) && flow.holdWait(for: .start, now: T.now) == 5, "B carries its own retained cooldown only")
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: T.now.addingTimeInterval(5)))
    }

    @Test func aLateRefusalForANumberTheUserHasMovedOffNeverShowsItsTimerBesideTheEligibleOne() {
        var flow = ChangeMobileFlow(allowResend: true)
        flow.setDraft("415 555 0100")
        let ticket = flow.beginStart(current: T.oldPhone, hasPassword: false, passwordFilled: false, now: T.now)!
        flow.setDraft("415 555 0199")
        flow.finishStart(ticket, .failed(.resendTooSoon(resendAt: T.now.addingTimeInterval(30))))
        #expect(flow.failure == nil, "A's refusal is not displayed while B is the draft")
        #expect(flow.canStart(hasPassword: false, passwordFilled: false, now: T.now) && flow.holdWait(for: .start, now: T.now) == 0)
        flow.setDraft("415 555 0100")
        #expect(!flow.canStart(hasPassword: false, passwordFilled: false, now: T.now), "the hold is still recorded for A")
    }

    @Test func aResendCooldownIsMatchedAgainstThePendingNumberNotAnyHold() {
        var flow = atCodeFor()
        flow.finishResend(flow.beginResend(now: Self.later)!, .failed(.resendTooSoon(resendAt: Self.later.addingTimeInterval(10))))
        #expect(flow.holdWait(for: .resend, now: Self.later) == 10)
        flow.edit()
        flow.setDraft("415 555 0199")
        flow.finishStart(flow.beginStart(current: T.oldPhone, hasPassword: false, passwordFilled: false, now: Self.later.addingTimeInterval(11))!, .success(sentFor("+14155550199", resendIn: 60)))
        #expect(flow.holdWait(for: .resend, now: Self.later.addingTimeInterval(11)) == 0, "a cooldown recorded for the first number does not gate the pending second number")
    }
}
