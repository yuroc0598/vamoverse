import Foundation

public struct SignUpToken: Equatable, Sendable {
    public let completionToken: String
    public let expiresAt: Date
    public init(completionToken: String, expiresAt: Date) { self.completionToken = completionToken; self.expiresAt = expiresAt }
}

public extension APIError {
    var endedWithoutAnAnswer: Bool { status == 0 || status >= 500 || (200..<300).contains(status) }
}

public enum SignInCopy {
    public static let loginTitle = "Sign in"
    public static let signUpTitle = "Sign up"
    public static let codeSignInTitle = "Sign in with a code"
    public static let resetTitle = "Reset password"
    public static let codeTitle = "Enter the code"
    public static let newPasswordTitle = "New password"
    public static let phoneLabel = "Phone number"
    public static let passwordLabel = "Password"
    public static let newPasswordLabel = "New password"
    public static let nameLabel = "Name"
    public static let codeLabel = "Verification code"
    public static let signIn = "Sign in"
    public static let forgot = "Forgot password?"
    public static let or = "or"
    public static let textCode = "Text me a sign-in code"
    public static let sendCode = "Send code"
    public static let verify = "Verify and continue"
    public static let createAccount = "Create account"
    public static let setNewPassword = "Set new password"
    public static let changeNumber = "Change number"
    public static let resendCode = "Resend code"
    public static let showPassword = "Show password"
    public static let hidePassword = "Hide password"
    public static let newHere = "New to Vamoverse?"
    public static let haveAccount = "Have an account?"
    public static let signUp = "Sign up"
    public static let backToSignIn = "Back to sign in"
    public static let timedOut = "The request timed out. Try again."
    public static let codeSent = "Code sent."
    public static let mismatch = "That number and password don’t match."
    public static let fallback = "Couldn’t continue. Try again."
    public static let startAgain = "Start again from Sign in."
    public static let expired = "That code has expired. Send a new one."
    public static let resetUnconfirmed = "We couldn’t confirm the change. Sign in with your new password, or ask for a new code if that doesn’t work."
    public static let resetUnanswered = "We couldn’t confirm the change. Check your connection and try again."
    public static let signUpMayExist = "If your account was created, sign in with your number and the password you chose."

    public static func sentTo(_ formatted: String) -> String { "We texted a code to \(formatted)" }
    public static func resendIn(_ seconds: Int) -> String { "Resend in \(seconds / 60):" + (seconds % 60 < 10 ? "0" : "") + "\(seconds % 60)" }
    public static func tryAgainIn(_ seconds: Int) -> String { "Try again in \(seconds) \(seconds == 1 ? "second" : "seconds")." }

    public static let reasons: [String: String] = [
        "invalid_phone": "Enter a valid mobile number.",
        "phone_not_supported": "Only US and Canada mobile numbers are supported for now.",
        "resend_too_soon": "Wait a few seconds before asking for another code.",
        "rate_limited": "Too many tries. Please wait a bit and try again.",
        "code_wrong": "That code isn’t right.",
        "code_expired": "That code has expired. Send a new one.",
        "too_many_attempts": "Too many wrong codes. Send a new one.",
        "no_code": "Send a code to this number first.",
        "code_locked": "Too many wrong codes for this number. Try again tomorrow.",
        "auth_unavailable": "We can’t send text messages right now. Try again in a moment.",
        "wrong_password": mismatch,
    ]

    public static func message(for error: APIError) -> String { error.reason.flatMap { reasons[$0] } ?? fallback }

    public static func destination(_ sent: PhoneCodeSent) -> String {
        let text = (sent.phoneText ?? sent.phone).trimmingCharacters(in: .whitespacesAndNewlines)
        return text.hasPrefix("+1 ") ? String(text.dropFirst(3)) : text
    }
}

public struct SignInFlow: Equatable, Sendable {
    public enum Intent: Equatable, Sendable {
        case login
        case code
        case signUp
        case reset

        public var wire: String? {
            switch self {
            case .login: nil
            case .code: "signIn"
            case .signUp: "signUp"
            case .reset: "resetPassword"
            }
        }
    }

    public enum Step: Equatable, Sendable {
        case phone
        case code(PhoneCodeSent)
        case details(SignUpToken)
    }

    public enum Focus: Equatable, Sendable { case phone, password, code, name, newPassword, resend, error }

    public struct Ticket: Equatable, Sendable {
        public enum Kind: Equatable, Sendable { case login, send, resend, verify, complete }
        public let id: Int
        public let kind: Kind
        public let intent: Intent
        public let phone: String
        public let code: String?
        public let token: SignUpToken?
    }

    public enum Verified: Equatable, Sendable {
        case session(AuthSignedIn, resetting: Bool)
        case token(SignUpToken)
    }

    public static let codeLength = 6

    public private(set) var intent: Intent = .login
    public private(set) var step: Step = .phone
    public private(set) var phone: String
    public private(set) var code = ""
    public private(set) var message: String?
    public private(set) var notice: String?
    public private(set) var focus: Focus?
    public private(set) var focusToken = 0
    public private(set) var busy: Ticket?
    public private(set) var busySince: Date?
    public private(set) var codeUsable = true
    public private(set) var holdUntil: Date?
    public private(set) var unansweredToken: String?
    private var issued = 0

    public init(phone: String = "", intent: Intent = .login) { self.phone = phone; self.intent = intent }

    public var isBusy: Bool { busy != nil }
    public var trimmedPhone: String { phone.trimmingCharacters(in: .whitespacesAndNewlines) }

    public static func normalizeCode(_ text: String) -> String { String(text.filter { ("0"..."9").contains($0) }.prefix(codeLength)) }

    public func canLogin(passwordFilled: Bool) -> Bool {
        if case .phone = step, intent == .login { return busy == nil && !trimmedPhone.isEmpty && passwordFilled }
        return false
    }

    public var canSend: Bool {
        if case .phone = step, intent != .login { return busy == nil && !trimmedPhone.isEmpty }
        return false
    }

    public var canVerify: Bool {
        if case .code = step { return busy == nil && codeUsable && code.count == Self.codeLength }
        return false
    }

    public func canComplete(nameFilled: Bool, passwordFilled: Bool) -> Bool {
        if case .details = step { return busy == nil && nameFilled && passwordFilled }
        return false
    }

    public func resendWait(now: Date) -> Int {
        guard case .code(let sent) = step else { return 0 }
        return max(0, Int(max(sent.resendAt, holdUntil ?? .distantPast).timeIntervalSince(now).rounded(.up)))
    }

    public func canResend(now: Date) -> Bool {
        if case .code = step { return busy == nil && resendWait(now: now) == 0 }
        return false
    }

    public mutating func go(_ next: Intent) {
        intent = next
        step = .phone
        code = ""
        message = nil
        notice = nil
        busy = nil
        busySince = nil
        holdUntil = nil
        codeUsable = true
        unansweredToken = nil
        raise(.phone)
    }

    public mutating func setPhone(_ text: String) {
        guard case .phone = step else { return }
        phone = text
        message = nil
    }

    public mutating func setCode(_ text: String) {
        guard case .code = step else { return }
        let normalized = Self.normalizeCode(text)
        if normalized != code { message = nil; notice = nil }
        code = normalized
    }

    public mutating func clearMessage() { message = nil }

    private mutating func issue(_ kind: Ticket.Kind, phone: String, code: String? = nil, token: SignUpToken? = nil) -> Ticket {
        issued += 1
        let ticket = Ticket(id: issued, kind: kind, intent: intent, phone: phone, code: code, token: token)
        busy = ticket
        busySince = Date()
        message = nil
        notice = nil
        focus = nil
        return ticket
    }

    public mutating func beginLogin(passwordFilled: Bool) -> Ticket? {
        guard canLogin(passwordFilled: passwordFilled) else { return nil }
        return issue(.login, phone: trimmedPhone)
    }

    public mutating func beginSend() -> Ticket? {
        guard canSend else { return nil }
        return issue(.send, phone: trimmedPhone)
    }

    public mutating func beginResend(now: Date) -> Ticket? {
        guard case .code(let sent) = step, canResend(now: now) else { return nil }
        return issue(.resend, phone: sent.phone)
    }

    public mutating func beginVerify() -> Ticket? {
        guard case .code(let sent) = step, canVerify else { return nil }
        return issue(.verify, phone: sent.phone, code: code)
    }

    public mutating func beginComplete(nameFilled: Bool, passwordFilled: Bool, now: Date) -> Ticket? {
        guard case .details(let token) = step, canComplete(nameFilled: nameFilled, passwordFilled: passwordFilled) else { return nil }
        if now >= token.expiresAt {
            if unansweredToken == token.completionToken {
                go(.login)
                notice = SignInCopy.signUpMayExist
                return nil
            }
            step = .phone
            message = SignInCopy.expired
            raise(.phone)
            return nil
        }
        return issue(.complete, phone: phone, token: token)
    }

    public mutating func finishLogin(_ ticket: Ticket, _ result: Result<AuthSignedIn, APIError>) -> AuthSignedIn? {
        guard busy == ticket, ticket.kind == .login else { return nil }
        busy = nil
        busySince = nil
        switch result {
        case .success(let signedIn):
            message = nil
            return signedIn
        case .failure(let error):
            message = SignInCopy.message(for: error)
            raise(error.reason == "wrong_password" ? .password : .error)
            return nil
        }
    }

    @discardableResult
    public mutating func finishSend(_ ticket: Ticket, _ result: Result<PhoneCodeSent, APIError>) -> Bool {
        guard busy == ticket, ticket.kind == .send || ticket.kind == .resend else { return false }
        busy = nil
        busySince = nil
        switch result {
        case .success(let sent):
            step = .code(sent)
            code = ""
            message = nil
            codeUsable = true
            holdUntil = nil
            notice = ticket.kind == .resend ? SignInCopy.codeSent : nil
            raise(.code)
        case .failure(let error):
            let reason = error.reason
            if case .code(let sent) = step, reason == "resend_too_soon", let resendAt = error.detail("resendAt").flatMap(VamoJSON.parseDate) {
                step = .code(PhoneCodeSent(phone: sent.phone, phoneText: sent.phoneText, expiresAt: sent.expiresAt, resendAt: resendAt, attemptsLeft: sent.attemptsLeft))
                raise(.resend)
                return true
            }
            if reason == "rate_limited" || reason == "code_locked", let retryAt = error.detail("retryAt").flatMap(VamoJSON.parseDate) { holdUntil = retryAt }
            message = SignInCopy.message(for: error)
            if case .phone = step { raise(reason == "invalid_phone" || reason == "phone_not_supported" ? .phone : .error) } else { raise(.resend) }
        }
        return true
    }

    public mutating func finishVerify(_ ticket: Ticket, _ result: Result<Verified, APIError>, now: Date) -> Verified? {
        guard busy == ticket, ticket.kind == .verify else { return nil }
        busy = nil
        busySince = nil
        switch result {
        case .success(let verified):
            code = ""
            message = nil
            if case .token(let token) = verified {
                step = .details(token)
                raise(.name)
                return nil
            }
            return verified
        case .failure(let error):
            code = ""
            message = SignInCopy.message(for: error)
            switch error.reason {
            case "code_wrong":
                raise(.code)
            case "no_code", "code_expired", "too_many_attempts":
                codeUsable = false
                raise(canResend(now: now) ? .resend : .error)
            case "code_locked":
                codeUsable = false
                if let retryAt = error.detail("retryAt").flatMap(VamoJSON.parseDate) { holdUntil = retryAt }
                raise(.error)
            default:
                raise(.error)
            }
            return nil
        }
    }

    public mutating func finishComplete(_ ticket: Ticket, _ result: Result<AuthSignedIn, APIError>) -> AuthSignedIn? {
        guard busy == ticket, ticket.kind == .complete else { return nil }
        busy = nil
        busySince = nil
        switch result {
        case .success(let signedIn):
            message = nil
            return signedIn
        case .failure(let error):
            if error.endedWithoutAnAnswer { unansweredToken = ticket.token?.completionToken }
            let maybe = unansweredToken != nil && unansweredToken == ticket.token?.completionToken
            switch error.reason {
            case "code_expired":
                if maybe {
                    go(.login)
                    notice = SignInCopy.signUpMayExist
                } else {
                    step = .phone
                    message = SignInCopy.expired
                }
                raise(.phone)
            case "sign_up_unavailable":
                go(.login)
                notice = maybe ? SignInCopy.signUpMayExist : SignInCopy.startAgain
                raise(.phone)
            case "weak_password", "common_password":
                message = error.plainMessage
                raise(.newPassword)
            default:
                if error.detail("field") == "displayName" { message = error.plainMessage; raise(.name) }
                else { message = SignInCopy.message(for: error); raise(.error) }
            }
            return nil
        }
    }

    public mutating func editNumber() {
        step = .phone
        code = ""
        message = nil
        notice = nil
        busy = nil
        busySince = nil
        holdUntil = nil
        codeUsable = true
        unansweredToken = nil
        raise(.phone)
    }

    public mutating func expireBusy(now: Date = Date(), timeout: TimeInterval = 30) -> String? {
        guard busy != nil, let since = busySince, now.timeIntervalSince(since) >= timeout else { return nil }
        busy = nil
        busySince = nil
        message = SignInCopy.timedOut
        return message
    }

    private mutating func raise(_ target: Focus) {
        focus = target
        focusToken += 1
    }
}
