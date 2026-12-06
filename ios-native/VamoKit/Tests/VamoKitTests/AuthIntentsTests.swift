import Foundation
import Testing
@testable import VamoKit

struct AuthIntentsTests {
    private func encoded<T: Encodable>(_ value: T) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return String(decoding: try encoder.encode(value), as: UTF8.self)
    }

    private func decode(_ json: String) throws -> AuthIntentVerified {
        try VamoJSON.decoder().decode(AuthIntentVerified.self, from: Data(json.utf8))
    }

    private let sessionJSON = #"{"session":{"token":"tok","refreshToken":"ref","expiresAt":"2026-12-07T00:00:00Z"},"next":"setup"}"#
    private let tokenJSON = #"{"completionToken":"abc.def","expiresAt":"2026-12-07T00:10:00Z"}"#

    @Test func theFourCommandsUseTheReviewedServerNames() {
        #expect(Command.authSendIntentCode.name == "auth.sendIntentCode")
        #expect(Command.authVerifyIntentCode.name == "auth.verifyIntentCode")
        #expect(Command.authCompleteSignUp.name == "auth.completeSignUp")
        #expect(Command.authCompleteReset.name == "auth.completeReset")
    }

    @Test func theInputsCarryExactlyTheReviewedFieldsAndAnExplicitIntentOnEverySendAndVerify() throws {
        #expect(try encoded(AuthIntentSendInput(phone: "(415) 555-0101", intent: "signUp")) == #"{"intent":"signUp","phone":"(415) 555-0101"}"#)
        #expect(try encoded(AuthIntentVerifyInput(phone: "+14155550101", code: "123456", intent: "resetPassword")) == #"{"code":"123456","intent":"resetPassword","phone":"+14155550101"}"#)
        #expect(try encoded(AuthCompleteSignUpInput(completionToken: "abc.def", displayName: "Alex", password: "pw")) == #"{"completionToken":"abc.def","displayName":"Alex","password":"pw"}"#)
        #expect(try encoded(AuthCompleteResetInput(password: "pw")) == #"{"password":"pw"}"#)
        #expect(SignInFlow.Intent.login.wire == nil && SignInFlow.Intent.code.wire == "signIn" && SignInFlow.Intent.signUp.wire == "signUp" && SignInFlow.Intent.reset.wire == "resetPassword")
    }

    @Test func aVerifyAnswerIsEitherASessionOrACompletionTokenNeverBoth() throws {
        let session = try decode(sessionJSON)
        #expect(session.signedIn?.session.token == "tok" && session.signedIn?.next == "setup" && session.completion == nil)
        let token = try decode(tokenJSON)
        #expect(token.completion?.completionToken == "abc.def" && token.completion?.expiresAt == VamoJSON.parseDate("2026-12-07T00:10:00Z") && token.signedIn == nil)
        #expect(throws: (any Error).self) { try decode("{}") }
        #expect(throws: (any Error).self) { try decode(#"{"completionToken":"x"}"#) }
    }

    @Test func eachIntentAcceptsOnlyItsOwnAnswerShape() throws {
        let session = try decode(sessionJSON)
        let token = try decode(tokenJSON)
        guard case .session(_, let signInResets)? = session.outcome(for: .code), case .session(_, let resetResets)? = session.outcome(for: .reset) else {
            Issue.record("a session answer was refused for sign-in or reset")
            return
        }
        #expect(!signInResets && resetResets, "only the reset verify is the restricted reset session")
        if case .token? = token.outcome(for: .signUp) {} else { Issue.record("sign-up did not yield its completion token") }
        #expect(session.outcome(for: .signUp) == nil, "a session answer never completes a sign-up")
        #expect(token.outcome(for: .code) == nil && token.outcome(for: .reset) == nil, "a completion token never signs anyone in or resets")
        #expect(session.outcome(for: .login) == nil && token.outcome(for: .login) == nil)
    }
}
