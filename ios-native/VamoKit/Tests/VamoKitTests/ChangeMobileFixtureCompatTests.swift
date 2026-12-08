import Foundation
import Testing
@testable import VamoKit

/// Provisional decode/compatibility checks against BE1's recorded Change mobile fixtures (interim 878f6df8). They run only when the
/// files exist in the Fixtures directory (they land through the integrated tree, owned by BE1) and never edit or add a recorded file.
struct ChangeMobileFixtureCompatTests {
    private static let directory: URL = {
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] { return URL(fileURLWithPath: override, isDirectory: true) }
        return URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures", isDirectory: true)
    }()

    private static func data(_ name: String) -> Data? { try? Data(contentsOf: directory.appendingPathComponent(name)) }
    private static var present: Bool { data("account.changePhoneStart.player.json") != nil && data("account.changePhoneVerify.coach.json") != nil }

    @Test(.enabled(if: ChangeMobileFixtureCompatTests.present)) func theSuccessFixturesDecodeIntoTheTypedAnswers() throws {
        for name in ["account.changePhoneStart.player.json", "account.changePhoneStart.coach.json", "account.changePhoneResend.player.json"] {
            let sent: PhoneCodeSent = try APIClient.decode(try #require(Self.data(name)), status: 200, label: name)
            #expect(sent.phone.hasPrefix("+1") && sent.expiresAt > sent.resendAt && sent.attemptsLeft == 5, "\(name)")
        }
        let verified: ChangeMobileVerified = try APIClient.decode(try #require(Self.data("account.changePhoneVerify.coach.json")), status: 200, label: "verify")
        #expect(verified.phone == verified.actor.phone && verified.phone.hasPrefix("+1") && verified.actor.hasPassword == true)
    }

    private static let errors: [(String, Int, ChangeMobileCommand, String)] = [
        ("account.changePhoneStart.guest.error-unauthorized.json", 401, .start, "unauthorized"),
        ("account.changePhoneStart.lee.error-reauth-required.json", 403, .start, "reauthRequired"),
        ("account.changePhoneStart.player.error-auth-unavailable.json", 503, .start, "unavailable+retryAt"),
        ("account.changePhoneStart.player.error-current-password-required.json", 400, .start, "currentPasswordRequired"),
        ("account.changePhoneStart.player.error-invalid-phone.json", 400, .start, "invalidPhone"),
        ("account.changePhoneStart.player.error-phone-not-supported.json", 400, .start, "phoneNotSupported"),
        ("account.changePhoneStart.player.error-rate-limited.json", 429, .start, "rateLimited+retryAt"),
        ("account.changePhoneStart.player.error-wrong-password.json", 400, .start, "wrongPassword+attempts"),
        ("account.changePhoneResend.player.error-no-code.json", 400, .resend, "noCode"),
        ("account.changePhoneResend.player.error-resend-too-soon.json", 429, .resend, "resendTooSoon+resendAt"),
        ("account.changePhoneVerify.coach.error-phone-changed.json", 409, .verify, "phoneChanged"),
        ("account.changePhoneVerify.player.error-code-expired.json", 400, .verify, "codeExpired"),
        ("account.changePhoneVerify.player.error-code-locked.json", 429, .verify, "locked+retryAt"),
        ("account.changePhoneVerify.player.error-code-wrong.json", 400, .verify, "codeWrong+attempts"),
        ("account.changePhoneVerify.player.error-no-code.json", 400, .verify, "noCode"),
        ("account.changePhoneVerify.player.error-too-many-attempts.json", 400, .verify, "tooManyAttempts"),
    ]

    private static func label(_ failure: ChangeMobileFailure) -> String {
        switch failure {
        case .unauthorized: "unauthorized"
        case .reauthRequired: "reauthRequired"
        case .unavailable(let at): at == nil ? "unavailable" : "unavailable+retryAt"
        case .currentPasswordRequired: "currentPasswordRequired"
        case .invalidPhone: "invalidPhone"
        case .phoneNotSupported: "phoneNotSupported"
        case .rateLimited(let at): at == nil ? "rateLimited" : "rateLimited+retryAt"
        case .wrongPassword(let left): left == nil ? "wrongPassword" : "wrongPassword+attempts"
        case .noCode: "noCode"
        case .resendTooSoon(let at): at == nil ? "resendTooSoon" : "resendTooSoon+resendAt"
        case .phoneChanged: "phoneChanged"
        case .codeExpired: "codeExpired"
        case .locked(let at): at == nil ? "locked" : "locked+retryAt"
        case .codeWrong(let left): left == nil ? "codeWrong" : "codeWrong+attempts"
        case .tooManyAttempts: "tooManyAttempts"
        default: "other"
        }
    }

    @Test(.enabled(if: ChangeMobileFixtureCompatTests.present), arguments: 0..<16) func everyRecordedErrorClassifiesToItsTypedFailureWithItsTimestamps(_ index: Int) throws {
        let row = Self.errors[index]
        let body = try #require(Self.data(row.0), "\(row.0)")
        var apiError: APIError?
        do { let _: JSONValue = try APIClient.decode(body, status: row.1, label: row.0) } catch { apiError = error }
        let failure = ChangeMobile.failure(of: try #require(apiError), for: row.2)
        #expect(Self.label(failure) == row.3, "\(row.0)")
    }
}
