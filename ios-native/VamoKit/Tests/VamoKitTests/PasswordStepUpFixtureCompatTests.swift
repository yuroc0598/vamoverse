import Foundation
import Testing
@testable import VamoKit

struct PasswordStepUpFixtureCompatTests {
    private static let directory: URL = {
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] { return URL(fileURLWithPath: override, isDirectory: true) }
        return URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures", isDirectory: true)
    }()

    private static func data(_ name: String) -> Data? { try? Data(contentsOf: directory.appendingPathComponent(name)) }
    private static var present: Bool { data("account.passwordProof.player.json") != nil && data("account.changePassword.player.json") != nil }

    private static func failure(_ name: String, status: Int) throws -> PasswordStepUp.Failure {
        let body = try #require(data(name), "\(name)")
        var apiError: APIError?
        do { let _: JSONValue = try APIClient.decode(body, status: status, label: name) } catch { apiError = error }
        return PasswordStepUp.failure(of: try #require(apiError, "\(name) must be an error answer"))
    }

    @Test(.enabled(if: PasswordStepUpFixtureCompatTests.present)) func theSuccessFixturesDecodeIntoTheTypedAnswers() throws {
        for name in ["account.passwordProof.player.json", "account.passwordCodeVerify.player.json"] {
            let proof: PasswordProof = try APIClient.decode(try #require(Self.data(name)), status: 200, label: name)
            #expect(proof.proof.hasPrefix("pwp_") && proof.proof.count > 8, "\(name)")
        }
        let sent: PasswordCodeSent = try APIClient.decode(try #require(Self.data("account.passwordCodeSend.player.json")), status: 200, label: "send")
        #expect(sent.phoneText == "(415) 555-0002" && sent.expiresAt > sent.resendAt && sent.attemptsLeft == 5)
        let changed: PasswordChanged = try APIClient.decode(try #require(Self.data("account.changePassword.player.json")), status: 200, label: "changePassword")
        #expect(changed == PasswordChanged(changed: true, signedOutOtherDevices: 0))
    }

    @Test(.enabled(if: PasswordStepUpFixtureCompatTests.present)) func theRecordedRefusalsClassifyToTheirTypedFailures() throws {
        #expect(try Self.failure("account.passwordProof.player.error-no-password.json", status: 400) == .noPassword)
        #expect(try Self.failure("account.passwordProof.player.error-wrong-password.json", status: 400) == .wrongPassword(attemptsLeft: 9))
        #expect(try Self.failure("account.passwordCodeVerify.player.error-code-wrong.json", status: 400) == .codeWrong(attemptsLeft: 4))
        #expect(try Self.failure("account.changePassword.player.error-weak-password.json", status: 400) == .weakPassword)
        #expect(try Self.failure("account.changePassword.player.error-proof-expired.json", status: 403) == .proofExpired)
        #expect(try Self.failure("account.changePassword.player.error-proof-invalid.json", status: 403) == .proofInvalid)
        #expect(try Self.failure("account.passwordProof.player.error-setup-required.json", status: 403) == .setupRequired)
        #expect(try Self.failure("account.passwordCodeSend.player.error-setup-required.json", status: 403) == .setupRequired)
        #expect(try Self.failure("account.passwordProof.player.error-reset-session.json", status: 403) == .setupRequired)
        let expected = try #require(VamoJSON.parseDate("2026-12-08T22:05:18.050Z"))
        #expect(try Self.failure("account.passwordCodeSend.player.error-resend-too-soon.json", status: 429) == .resendTooSoon(resendAt: expected))
    }

    @Test(.enabled(if: PasswordStepUpFixtureCompatTests.present)) func aRecordedRefusalIsHonouredOnlyWithItsContractStatus() throws {
        #expect(try Self.failure("account.passwordProof.player.error-wrong-password.json", status: 403) == .unknown)
        #expect(try Self.failure("account.changePassword.player.error-proof-expired.json", status: 400) == .unknown)
    }
}
