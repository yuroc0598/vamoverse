import Foundation
import Testing
@testable import VamoKit

struct PrepaidPackTests {
    @Test func savesExactLengthForNewAndExistingPacks() throws {
        let newPack = PackageInput(name: "Private lessons", credits: 5, priceCents: 6000, validDays: nil, durationMinutes: 45, kinds: ["private"])
        let existingPack = PackageInput(id: "pkg_1", name: "Private lessons", credits: 5, priceCents: 6000, validDays: 180, durationMinutes: 90, kinds: ["private"], active: false)
        let draft = try payload(newPack)
        let update = try payload(existingPack)
        #expect(draft["durationMinutes"] as? Int == 45)
        #expect(draft["kinds"] as? [String] == ["private"])
        #expect(draft["validDays"] is NSNull)
        #expect(update["durationMinutes"] as? Int == 90)
        #expect(update["id"] as? String == "pkg_1")
        #expect(update["active"] as? Bool == false)
    }

    @Test func decodesExactLengthWithoutInventingOneForLegacyPacks() throws {
        let prefix = #"{"id":"pkg_1","name":"Private lessons","credits":5,"priceCents":6000,"processingFeeCents":200,"totalCents":6200,"kinds":["private"],"active":true"#
        let sized = Data((prefix + #", "durationMinutes":45}"#).utf8)
        let legacy = Data((prefix + #", "durationMinutes":null}"#).utf8)
        let decoder = VamoJSON.decoder()
        #expect(try decoder.decode(OwnPackage.self, from: sized).durationMinutes == 45)
        #expect(try decoder.decode(OwnPackage.self, from: legacy).durationMinutes == nil)
        #expect(try decoder.decode(CreditPackage.self, from: sized).durationMinutes == 45)
        #expect(try decoder.decode(CreditPackage.self, from: legacy).durationMinutes == nil)
    }

    private func payload(_ pack: PackageInput) throws -> [String: Any] {
        let bytes = try VamoJSON.encoder().encode(pack)
        return try #require(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
    }
}
