import Foundation
import Testing
@testable import VamoKit

struct ProfileVisibilityTests {
    @Test func switchesDecodeAndUnknownKeyKeepsPage() throws {
        let body = #"{"switches":[{"key":"aboutMe","visible":true,"note":null},{"key":"rating","visible":false,"note":"coaches_still_see_rating"},{"key":"somethingNew","visible":true,"note":"later"}]}"#
        let page = try VamoJSON.decoder().decode(ProfileVisibility.self, from: Data(body.utf8))
        #expect(page.switches.count == 3)
        #expect(page.isOn(.aboutMe) && !page.isOn(.rating))
        #expect(page.unknownKeys == ["somethingNew"])
        #expect(page.note(.rating) == "coaches_still_see_rating")
        #expect(page.switches[2].known == nil)
    }

    @Test func missingSwitchesFallBackToDefaults() throws {
        let empty = try VamoJSON.decoder().decode(ProfileVisibility.self, from: Data(#"{"switches":[]}"#.utf8))
        #expect(!empty.isOn(.family))
        #expect(empty.isOn(.aboutMe) && empty.isOn(.city) && empty.isOn(.rating) && empty.isOn(.followCounts))
        #expect(empty.isOn(.prices) && empty.isOn(.homeCourts) && empty.isOn(.credentials) && empty.isOn(.openClasses))
        #expect(empty.note(.city) == nil && empty.unknownKeys.isEmpty)
    }

    @Test func patchSendsFlatKeys() throws {
        let patch = ProfileVisibilityPatch([.city: false, .family: true])
        let body = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(patch)) as? [String: Any] ?? [:]
        #expect(body["city"] as? Bool == false && body["family"] as? Bool == true)
        #expect(body.count == 2)
    }

    @Test func openClassVisibilityRoundTrips() throws {
        let input = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(OpenClassVisibilityInput(offeringId: "off_1", visible: false))) as? [String: Any] ?? [:]
        #expect(input["offeringId"] as? String == "off_1" && input["visible"] as? Bool == false)
        let saved = try VamoJSON.decoder().decode(OpenClassVisibility.self, from: Data(#"{"offeringId":"off_1","visible":false}"#.utf8))
        #expect(saved == OpenClassVisibility(offeringId: "off_1", visible: false))
    }

    @Test func onlyTheKnownNoteRenders() {
        #expect(ProfileVisibilityText.note("coaches_still_see_rating") == "Your coaches still see your rating.")
        #expect(ProfileVisibilityText.note(nil) == nil && ProfileVisibilityText.note("whatever_next") == nil)
    }
}
