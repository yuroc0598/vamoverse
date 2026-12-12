import Foundation

// Approved Change mobile copy (Yurong-approved four-screen mock, canonical a/4466456606951250, copy table authoritative).
// The server supplies every wait: nothing here invents a deadline for a missing timestamp.

public enum ChangeMobileCopy {
    public static let title = "Change mobile number"
    public static let verifyTitle = "Verify mobile number"
    public static let profileRow = "Mobile"
    public static let currentLabel = "Current mobile"
    public static let helper = "Your new number is verified before it replaces your current one."
    public static let numberLabel = "New mobile number"
    public static let passwordLabel = "Current password"
    public static let send = "Send code"
    public static let sendNew = "Send new code"
    public static let requesting = "Requesting code…"
    public static let codeLabel = "Verification code"
    public static let codePlaceholder = "6-digit code"
    public static let verify = "Verify number"
    public static let verifying = "Verifying…"
    public static let resend = "Resend code"
    public static let edit = "Edit number"
    public static let checkProfile = "Check Profile"
    public static let signInAgain = "Sign in again"
    public static let updated = "Your mobile number was updated."
    public static let codeRequested = "Code requested."
    public static let tryAgain = "Try again"
    public static let couldntConfirmRequest = "We couldn't confirm that. Try again."
    /// The committed approved spec these strings and states follow (mocks/spec/change-mobile.html).
    public static let specCommit = "7b23c887"

    public static let invalidNumber = "Enter a valid mobile number with area code."
    public static let unsupportedNumber = invalidNumber
    public static let wrongPassword = "That current password didn’t match."
    public static let passwordRequired = "Enter your current password."
    public static let wrongCode = "That code didn't match."
    public static let expired = "Code expired."
    public static let reauth = "Sign in again to continue."
    public static let unconfirmed = "Couldn't confirm the change."
    public static let changedElsewhere = "Your mobile number changed."

    public static func enter(_ formatted: String) -> String { "Enter the code for \(formatted)." }

    /// "Try again later · 0:45", or plain "Try again later." when the server supplied no time.
    public static func tryAgainLater(seconds: Int?) -> String {
        guard let seconds else { return "Try again later." }
        return "Try again later · \(clock(seconds))"
    }

    /// m:ss below an hour, h:mm:ss from an hour up (59:59 is followed by 1:00:00).
    public static func clock(_ seconds: Int) -> String {
        let total = max(0, seconds)
        let two = { (value: Int) in (value < 10 ? "0" : "") + "\(value)" }
        if total >= 3_600 { return "\(total / 3_600):\(two(total / 60 % 60)):\(two(total % 60))" }
        return "\(total / 60):\(two(total % 60))"
    }

    public enum Context: Sendable, Equatable { case start, verify }

    /// The inline line for a failure. `wait` is the remaining seconds of the matching server time (flow.holdWait / resendWait).
    /// A timed failure whose time has passed shows nothing (the controls are eligible again); a failure with no server time
    /// shows plain "Try again later." and gates nothing.
    public static func message(for failure: ChangeMobileFailure, context: Context, wait: Int) -> String? {
        switch failure {
        case .invalidPhone: return invalidNumber
        case .phoneNotSupported: return unsupportedNumber
        case .currentPasswordRequired: return passwordRequired
        case .wrongPassword: return wrongPassword
        case .reauthRequired: return reauth
        case .rateLimited(let at), .locked(let at), .resendTooSoon(let at), .unavailable(let at):
            guard at != nil else { return tryAgainLater(seconds: nil) }
            return wait > 0 ? tryAgainLater(seconds: wait) : nil
        case .codeWrong: return wrongCode
        case .codeExpired, .noCode, .tooManyAttempts: return expired
        case .phoneChanged: return changedElsewhere
        case .notChanged: return unconfirmed
        case .unknown: return context == .verify ? unconfirmed : couldntConfirmRequest
        case .unauthorized, .superseded: return nil
        }
    }

    /// The same line without a countdown, for a one-time accessibility announcement.
    public static func announcement(for failure: ChangeMobileFailure, context: Context) -> String? {
        switch failure {
        case .rateLimited, .locked, .resendTooSoon, .unavailable: tryAgainLater(seconds: nil)
        default: message(for: failure, context: context, wait: 0)
        }
    }

    /// A wait line is neutral information (shown in the secondary colour); everything else is an error line.
    public static func isWait(_ failure: ChangeMobileFailure, context: Context) -> Bool {
        switch failure {
        case .rateLimited, .locked, .resendTooSoon, .unavailable: true
        case .unknown: context == .start
        default: false
        }
    }

    /// Failures that return the user to a fresh Start for a new code.
    public static func offersNewCode(_ failure: ChangeMobileFailure?) -> Bool { failure == .codeExpired || failure == .noCode || failure == .tooManyAttempts }
}

public enum ChangeMobileNotice: Sendable, Equatable { case codeRequested }
