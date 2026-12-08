import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private static let codeSent = Data(#"{"data":{"phone":"+14155550100","phoneText":"(415) 555-0100","expiresAt":"2027-01-15T08:10:00.000Z","resendAt":"2027-01-15T08:00:30.000Z","attemptsLeft":5}}"#.utf8)
    private static let verifiedBody = Data(#"{"data":{"actor":{"userId":"u1","phone":"+14155550100","phoneText":"(415) 555-0100","displayName":"Dave Kim","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1"},"phone":"+14155550100","phoneText":"(415) 555-0100"}}"#.utf8)

    private actor ChangeSwitch {
        private var current = true
        func isCurrent() -> Bool { current }
        func change() { current = false }
    }

    private func changeBody(_ request: URLRequest?) -> String { request?.httpBody.map { String(decoding: $0, as: UTF8.self) } ?? "" }

    @Test func startPostsOneBodyToTheStartCommandWithTheBearerAndDecodesTheSentShape() async throws {
        StubProtocol.reset { _ in (200, Self.codeSent) }
        let answer = await ChangeMobile.start(client(), phone: "415 555 0100", currentPassword: "pw", stillCurrent: { true })
        #expect(answer.value?.phone == "+14155550100" && answer.value?.attemptsLeft == 5 && answer.failure == nil)
        let request = try #require(StubProtocol.requests.first)
        #expect(StubProtocol.requests.count == 1 && request.url?.path() == "/api/commands/account.changePhoneStart")
        let body = changeBody(request)
        #expect(body.contains(#""phone":"415 555 0100""#) && body.contains(#""currentPassword":"pw""#))
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer tok_123")
    }

    @Test func aPasswordlessStartSendsNoPasswordKey() async throws {
        StubProtocol.reset { _ in (200, Self.codeSent) }
        _ = await ChangeMobile.start(client(), phone: "415 555 0100", currentPassword: nil, stillCurrent: { true })
        #expect(!changeBody(StubProtocol.requests.first).contains("currentPassword"))
    }

    @Test func verifyPostsToTheVerifyCommandAndClaimsSuccessOnlyForTheVerifiedNumber() async throws {
        StubProtocol.reset { _ in (200, Self.verifiedBody) }
        let answer = await ChangeMobile.verify(client(), phone: "+14155550100", code: "123456", stillCurrent: { true })
        #expect(answer.value?.phone == "+14155550100" && answer.value?.actor.phone == "+14155550100" && answer.failure == nil)
        #expect(StubProtocol.requests.first?.url?.path() == "/api/commands/account.changePhoneVerify")
        #expect(changeBody(StubProtocol.requests.first).contains(#""code":"123456""#))
        // a 200 for a different number, or one that does not decode strictly, is never a claimed success
        StubProtocol.reset { _ in (200, Self.verifiedBody) }
        let other = await ChangeMobile.verify(client(), phone: "+14155550999", code: "123456", stillCurrent: { true })
        #expect(other.value == nil && other.failure == .unknown)
        StubProtocol.reset { _ in (200, Data(#"{"data":{"phone":"+14155550100"}}"#.utf8)) }
        let partial = await ChangeMobile.verify(client(), phone: "+14155550100", code: "123456", stillCurrent: { true })
        #expect(partial.value == nil && partial.failure == .unknown)
    }

    @Test func resendPostsToTheResendCommandWithOnlyThePhone() async throws {
        StubProtocol.reset { _ in (200, Self.codeSent) }
        let answer = await ChangeMobile.resend(client(), phone: "+14155550100", stillCurrent: { true })
        #expect(answer.value?.phone == "+14155550100")
        #expect(StubProtocol.requests.first?.url?.path() == "/api/commands/account.changePhoneResend")
        #expect(!changeBody(StubProtocol.requests.first).contains("currentPassword"))
    }

    @Test func aSentAnswerThatDoesNotDecodeOrNamesNoNumberIsUnknownNotACode() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"data":{"phone":"+14155550100"}}"#.utf8)) }
        let partial = await ChangeMobile.start(client(), phone: "415", currentPassword: nil, stillCurrent: { true })
        #expect(partial.value == nil && partial.failure == .unknown)
        StubProtocol.reset { _ in (200, Data(#"{"data":{"phone":"","expiresAt":"2027-01-15T08:10:00.000Z","resendAt":"2027-01-15T08:00:30.000Z","attemptsLeft":5}}"#.utf8)) }
        let empty = await ChangeMobile.start(client(), phone: "415", currentPassword: nil, stillCurrent: { true })
        #expect(empty.value == nil && empty.failure == .unknown)
    }

    @Test func theContractErrorEnvelopesClassifyThroughTheRealTransport() async throws {
        let cases: [(Int, String, ChangeMobileFailure)] = [
            (400, #"{"error":{"code":"bad_request","message":"Enter a valid number.","details":{"reason":"invalid_phone","field":"phone"}}}"#, .invalidPhone),
            (400, #"{"error":{"code":"bad_request","message":"That password is incorrect.","details":{"reason":"wrong_password","attemptsLeft":4,"field":"currentPassword"}}}"#, .wrongPassword(attemptsLeft: 4)),
            (403, #"{"error":{"code":"forbidden","message":"Sign in again first.","details":{"reason":"reauth_required"}}}"#, .reauthRequired),
            (503, #"{"error":{"code":"unavailable","message":"Texting is unavailable.","details":{"reason":"auth_unavailable"}}}"#, .unavailable(retryAt: nil)),
            (500, #"{"error":{"code":"internal","message":"Something went wrong."}}"#, .unknown),
        ]
        for (status, body, expected) in cases {
            StubProtocol.reset { _ in (status, Data(body.utf8)) }
            let answer = await ChangeMobile.start(client(), phone: "415", currentPassword: "pw", stillCurrent: { true })
            #expect(answer.failure == expected && answer.value == nil && StubProtocol.requests.count == 1, "\(status)")
        }
        StubProtocol.reset { _ in (409, Data(#"{"error":{"code":"conflict","message":"Changed.","details":{"reason":"phone_changed"}}}"#.utf8)) }
        let conflict = await ChangeMobile.verify(client(), phone: "+14155550100", code: "123456", stillCurrent: { true })
        #expect(conflict.failure == .phoneChanged)
    }

    @Test func anUnauthorizedAnswerIsOnePostNeverARefreshOrReplay() async throws {
        let tokens = TokenRefreshTests.Tokens(current: "first-viewer", next: "fresh")
        let api = TokenRefreshTests().client(tokens)
        StubProtocol.reset { _ in (401, TokenRefreshTests.unauthorized) }
        let answer = await ChangeMobile.verify(api, phone: "+14155550100", code: "123456", stillCurrent: { true })
        #expect(answer.failure == .unauthorized && StubProtocol.requests.count == 1)
        #expect(StubProtocol.requests.first?.value(forHTTPHeaderField: "Authorization") == "Bearer first-viewer")
        #expect(await tokens.refreshes == 0)
    }

    @Test func aDepartedStepNeverPostsAndAnswersSuperseded() async throws {
        StubProtocol.reset { _ in (200, Self.codeSent) }
        let gate = ChangeSwitch()
        await gate.change()
        let answer = await ChangeMobile.start(client(), phone: "415", currentPassword: "pw", stillCurrent: { await gate.isCurrent() })
        #expect(answer.failure == .superseded && StubProtocol.requests.isEmpty)
    }

    @Test func aNetworkFailureIsUnknownAndIsNotReplayed() async throws {
        StubProtocol.reset { _ in throw URLError(.networkConnectionLost) }
        let answer = await ChangeMobile.verify(client(), phone: "+14155550100", code: "123456", stillCurrent: { true })
        #expect(answer.failure == .unknown && StubProtocol.requests.count == 1)
    }
}
