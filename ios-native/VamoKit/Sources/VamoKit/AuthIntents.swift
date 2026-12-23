import Foundation

public struct AuthIntentSendInput: Encodable, Sendable, Equatable {
    public let phone: String
    public let intent: String
    public init(phone: String, intent: String) { self.phone = phone; self.intent = intent }
}

public struct AuthIntentVerifyInput: Encodable, Sendable, Equatable {
    public let phone: String
    public let code: String
    public let intent: String
    public init(phone: String, code: String, intent: String) { self.phone = phone; self.code = code; self.intent = intent }
}

public struct AuthCompleteSignUpInput: Encodable, Sendable, Equatable {
    public let completionToken: String
    public let displayName: String
    public let password: String
    public init(completionToken: String, displayName: String, password: String) {
        self.completionToken = completionToken; self.displayName = displayName; self.password = password
    }
}

public struct AuthCompleteResetInput: Encodable, Sendable, Equatable {
    public let password: String
    public init(password: String) { self.password = password }
}

public struct AuthIntentVerified: Decodable, Sendable, Equatable {
    public let signedIn: AuthSignedIn?
    public let completion: SignUpToken?

    private enum Keys: String, CodingKey { case completionToken, expiresAt }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Keys.self)
        if container.contains(.completionToken) {
            completion = SignUpToken(completionToken: try container.decode(String.self, forKey: .completionToken), expiresAt: try container.decode(Date.self, forKey: .expiresAt))
            signedIn = nil
        } else {
            signedIn = try AuthSignedIn(from: decoder)
            completion = nil
        }
    }

    public func outcome(for intent: SignInFlow.Intent) -> SignInFlow.Verified? {
        if let completion, intent == .signUp { return .token(completion) }
        if let signedIn, intent == .code || intent == .reset { return .session(signedIn, resetting: intent == .reset) }
        return nil
    }
}

extension Call where Input == AuthIntentSendInput, Output == PhoneCodeSent { public static var sendCode: Self { .init(.sendCode) } }
extension Call where Input == AuthIntentVerifyInput, Output == AuthIntentVerified { public static var verifyCode: Self { .init(.verifyCode) } }
extension Call where Input == AuthCompleteSignUpInput, Output == AuthSignedIn { public static var completeSignUp: Self { .init(.completeSignUp) } }
extension Call where Input == AuthCompleteResetInput, Output == AuthSignedIn { public static var completePasswordReset: Self { .init(.completePasswordReset) } }
