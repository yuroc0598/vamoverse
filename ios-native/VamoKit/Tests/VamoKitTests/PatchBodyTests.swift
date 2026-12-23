import Foundation
import Testing
@testable import VamoKit

struct PatchBodyTests {
    private func body(_ input: some Encodable) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
    }

    @Test func courtToggleKeepsEveryOtherField() throws {
        let sent = try body(ChangeCourtInput(courtId: "crt_1", active: false))
        #expect(Set(sent.keys) == ["courtId", "active"])
    }

    @Test func clearingSendsAnExplicitNull() throws {
        let sent = try body(PlayerProfilePatch(playerId: "ply_1", field: .ntrp, text: ""))
        #expect(Set(sent.keys) == ["playerId", "ntrp"])
        #expect(sent["ntrp"] is NSNull)
    }
}
