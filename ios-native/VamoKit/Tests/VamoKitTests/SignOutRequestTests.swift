import Foundation
import Testing
@testable import VamoKit

struct SignOutRequestTests {
    private func json(_ input: AuthSignOutInput) throws -> [String: Any] {
        let data = try VamoJSON.encoder().encode(input)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func theRefreshTokenIsTheCredentialSoARotatedSessionCanStillBeRevoked() {
        let input = SignOutRequest.input(refreshToken: "aus_1.old-secret", accessToken: "stale-access", deviceToken: nil)
        #expect(input.token == "aus_1.old-secret")
        #expect(input.deviceToken == nil)
    }

    @Test func aMissingOrEmptyRefreshTokenFallsBackToTheAccessToken() {
        let missing = SignOutRequest.input(refreshToken: nil, accessToken: "access", deviceToken: nil)
        let empty = SignOutRequest.input(refreshToken: "", accessToken: "access", deviceToken: nil)
        #expect(missing.token == "access")
        #expect(empty.token == "access")
    }

    @Test func theDeviceTokenTravelsInTheSameRequestOnlyWhenOneIsRegistered() throws {
        let device = String(repeating: "ab", count: 32)
        let with = SignOutRequest.input(refreshToken: "aus_1.s", accessToken: "a", deviceToken: device)
        let without = SignOutRequest.input(refreshToken: "aus_1.s", accessToken: "a", deviceToken: nil)
        let blank = SignOutRequest.input(refreshToken: "aus_1.s", accessToken: "a", deviceToken: "")
        let withJSON = try json(with)
        let withoutJSON = try json(without)
        let blankJSON = try json(blank)
        #expect(withJSON["token"] as? String == "aus_1.s")
        #expect(withJSON["deviceToken"] as? String == device)
        #expect(withoutJSON["deviceToken"] == nil)
        #expect(blankJSON["deviceToken"] == nil)
    }

    @Test func theRequestCarriesNoUserIdentityTheServerDerivesTheUserFromTheSession() throws {
        let input = SignOutRequest.input(refreshToken: "aus_1.s", accessToken: "a", deviceToken: String(repeating: "cd", count: 32))
        let keys = Set(try json(input).keys)
        #expect(keys == ["token", "deviceToken"])
    }

    @Test func theCommandNameIsTheExistingSignOut() {
        let name = Command<AuthSignOutInput, Ignored>.authSignOut.name
        #expect(name == "auth.signOut")
    }
}
