import Foundation

public enum ResetFinishOutcome: Equatable, Sendable {
    case fresh(AuthSignedIn)
    case rejected(String)
    case refused(String)
    case unconfirmed
    case unanswered(String)
}

public enum CodeFlowGateway {
    public static func send(_ api: APIClient, phone: String, intent: SignInFlow.Intent) async throws(APIError) -> PhoneCodeSent {
        guard let wire = intent.wire else { throw APIError(code: "bad_request", message: "", status: 400) }
        return try await api.runOnce(.authSendIntentCode, AuthIntentSendInput(phone: phone, intent: wire))
    }

    public static func verify(_ api: APIClient, phone: String, code: String, intent: SignInFlow.Intent) async throws(APIError) -> SignInFlow.Verified {
        guard let wire = intent.wire else { throw APIError(code: "bad_request", message: "", status: 400) }
        let answer = try await api.runOnce(.authVerifyIntentCode, AuthIntentVerifyInput(phone: phone, code: code, intent: wire))
        guard let outcome = answer.outcome(for: intent) else { throw APIError(code: "bad_response", message: "", status: 502) }
        return outcome
    }

    public static func complete(_ api: APIClient, token: SignUpToken, name: String, password: String) async throws(APIError) -> AuthSignedIn {
        try await api.runOnce(.authCompleteSignUp, AuthCompleteSignUpInput(completionToken: token.completionToken, displayName: name, password: password))
    }

    public static func finishReset(_ api: APIClient, password: String) async -> ResetFinishOutcome {
        do throws(APIError) {
            return .fresh(try await api.runOnce(.authCompleteReset, AuthCompleteResetInput(password: password)))
        } catch {
            return classify(error)
        }
    }

    public static func classify(_ error: APIError) -> ResetFinishOutcome {
        if error.isUnauthorized || error.reason == "reset_required" { return .unconfirmed }
        if error.endedWithoutAnAnswer { return .unanswered(SignInCopy.resetUnanswered) }
        if error.status == 400 { return .rejected(error.plainMessage) }
        return .refused(SignInCopy.message(for: error))
    }
}
