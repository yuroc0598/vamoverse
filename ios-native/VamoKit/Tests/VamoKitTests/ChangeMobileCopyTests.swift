import Foundation
import Testing
@testable import VamoKit

struct ChangeMobileCopyTests {
    private typealias C = ChangeMobileCopy

    @Test func theApprovedStringsAreExact() {
        #expect(C.title == "Change mobile number" && C.verifyTitle == "Verify mobile number" && C.currentLabel == "Current mobile")
        #expect(C.helper == "Your new number is verified before it replaces your current one.")
        #expect(C.numberLabel == "New mobile number" && C.passwordLabel == "Current password" && C.send == "Send code" && C.sendNew == "Send new code")
        #expect(C.codeLabel == "Verification code" && C.codePlaceholder == "6-digit code" && C.verify == "Verify number" && C.resend == "Resend code" && C.edit == "Edit number")
        #expect(C.requesting == "Requesting code…" && C.verifying == "Verifying…" && C.codeRequested == "Code requested.")
        #expect(C.checkProfile == "Check Profile" && C.signInAgain == "Sign in again" && C.updated == "Your mobile number was updated.")
        #expect(C.enter("(415) 555-0199") == "Enter the code for (415) 555-0199.")
        #expect(C.invalidNumber == "Enter a valid mobile number with area code." && C.unsupportedNumber == C.invalidNumber, "one line for invalid format and unsupported region")
        #expect(C.wrongPassword == "That current password didn’t match." && C.wrongCode == "That code didn't match." && C.expired == "Code expired.")
        #expect(C.reauth == "Sign in again to continue." && C.unconfirmed == "Couldn't confirm the change." && C.changedElsewhere == "Your mobile number changed.")
    }

    @Test func noApprovedLineStillOffersAnICanClause() {
        let all = [C.helper, C.invalidNumber, C.unsupportedNumber, C.wrongPassword, C.passwordRequired, C.wrongCode, C.expired, C.reauth, C.unconfirmed, C.changedElsewhere, C.tryAgainLater(seconds: nil), C.tryAgainLater(seconds: 45)]
        for line in all { #expect(!line.contains("I can"), "\(line)") }
    }

    @Test func theCountdownIsMinutesAndTwoDigitSeconds() {
        #expect(C.tryAgainLater(seconds: 45) == "Try again later · 0:45" && C.tryAgainLater(seconds: 65) == "Try again later · 1:05")
        #expect(C.clock(3_599) == "59:59" && C.clock(3_600) == "1:00:00" && C.clock(3_601) == "1:00:01" && C.clock(18_720) == "5:12:00" && C.clock(86_400) == "24:00:00")
        #expect(C.tryAgainLater(seconds: nil) == "Try again later." && C.clock(-5) == "0:00")
    }

    @Test func aTimedFailureCountsDownThenDisappearsAndAMissingTimeInventsNoDeadline() {
        let at = Date(timeIntervalSince1970: 1_800_000_045)
        #expect(C.message(for: .rateLimited(retryAt: at), context: .start, wait: 45) == "Try again later · 0:45")
        #expect(C.message(for: .locked(retryAt: at), context: .verify, wait: 12) == "Try again later · 0:12")
        #expect(C.message(for: .resendTooSoon(resendAt: at), context: .verify, wait: 3) == "Try again later · 0:03")
        #expect(C.message(for: .rateLimited(retryAt: at), context: .start, wait: 0) == nil, "re-enabled at zero")
        #expect(C.message(for: .rateLimited(retryAt: nil), context: .start, wait: 0) == "Try again later.")
        #expect(C.message(for: .unavailable(retryAt: nil), context: .start, wait: 0) == "Try again later.")
        #expect(C.message(for: .unavailable(retryAt: at), context: .start, wait: 18_720) == "Try again later · 5:12:00")
        #expect(C.message(for: .unavailable(retryAt: at), context: .start, wait: 0) == nil)
        #expect(C.message(for: .tooManyAttempts, context: .verify, wait: 0) == "Code expired.", "no retry timestamp exists for an exhausted code: the new-code path, never an invented countdown")
    }

    @Test func eachFailureHasTheApprovedLine() {
        #expect(C.message(for: .invalidPhone, context: .start, wait: 0) == C.invalidNumber)
        #expect(C.message(for: .phoneNotSupported, context: .start, wait: 0) == C.unsupportedNumber)
        #expect(C.message(for: .wrongPassword(attemptsLeft: 3), context: .start, wait: 0) == C.wrongPassword)
        #expect(C.message(for: .currentPasswordRequired, context: .start, wait: 0) == C.passwordRequired)
        #expect(C.message(for: .reauthRequired, context: .start, wait: 0) == C.reauth)
        #expect(C.message(for: .codeWrong(attemptsLeft: 2), context: .verify, wait: 0) == C.wrongCode)
        #expect(C.message(for: .codeExpired, context: .start, wait: 0) == C.expired && C.message(for: .noCode, context: .start, wait: 0) == C.expired)
        #expect(C.message(for: .phoneChanged, context: .start, wait: 0) == C.changedElsewhere)
        #expect(C.message(for: .notChanged, context: .start, wait: 0) == C.unconfirmed)
        #expect(C.message(for: .unknown, context: .verify, wait: 0) == C.unconfirmed)
        #expect(C.message(for: .unknown, context: .start, wait: 0) == "We couldn't confirm that. Try again.", "a Start/Resend with no answer claims neither that a code was sent nor that the change happened")
        #expect(C.tryAgain == "Try again" && C.specCommit == "7b23c887")
        #expect(C.message(for: .unauthorized, context: .start, wait: 0) == nil && C.message(for: .superseded, context: .verify, wait: 0) == nil)
    }

    @Test func waitLinesAreNeutralAndEveryOtherLineIsAnError() {
        let at = Date(timeIntervalSince1970: 1_800_000_045)
        let waits: [ChangeMobileFailure] = [.rateLimited(retryAt: at), .locked(retryAt: at), .resendTooSoon(resendAt: at), .unavailable(retryAt: at), .unavailable(retryAt: nil)]
        #expect(waits.map { C.isWait($0, context: .verify) }.allSatisfy { $0 })
        let errors: [ChangeMobileFailure] = [.invalidPhone, .wrongPassword(attemptsLeft: 1), .reauthRequired, .codeWrong(attemptsLeft: 1), .codeExpired, .tooManyAttempts, .phoneChanged, .notChanged]
        #expect(errors.map { C.isWait($0, context: .start) }.allSatisfy { !$0 })
        #expect(C.isWait(.unknown, context: .start) && !C.isWait(.unknown, context: .verify))
    }

    @Test func theAnnouncementNeverCarriesTheCountdown() {
        let at = Date(timeIntervalSince1970: 1_800_000_045)
        #expect(C.announcement(for: .locked(retryAt: at), context: .verify) == "Try again later.")
        #expect(C.announcement(for: .codeWrong(attemptsLeft: nil), context: .verify) == C.wrongCode)
    }

    @Test func onlyAnExpiredOrMissingCodeOffersSendNewCode() {
        #expect(C.offersNewCode(.codeExpired) && C.offersNewCode(.noCode))
        #expect(C.offersNewCode(.tooManyAttempts) && !C.offersNewCode(.reauthRequired) && !C.offersNewCode(nil) && !C.offersNewCode(.unknown))
    }
}
