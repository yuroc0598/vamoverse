import Foundation
import Testing
@testable import VamoKit

struct CalendarChipPortraitTests {
    private static let photo = "/api/photos/pho_0123456789abcdef0123456789abcdef"

    private static func result(_ chips: String) -> CalendarListResult {
        try! VamoJSON.decoder().decode(CalendarListResult.self, from: Data(#"{"today":"2026-12-04","chips":\#(chips),"items":[],"empty":null,"nextDate":null}"#.utf8))
    }

    @Test func aChipDecodesWithAnOptionalPortraitAndOlderPayloadsStillDecode() {
        let list = Self.result(#"[{"key":"all","label":"All","color":null},{"key":"me","label":"I play","color":1},{"key":"ply_a","label":"Mia","color":2,"photoUrl":"\#(Self.photo)"},{"key":"ply_b","label":"Zed","color":3,"photoUrl":null},{"key":"ply_c","label":"Old","color":4}]"#)
        #expect(list.chips.map(\.photoUrl) == [nil, nil, Self.photo, nil, nil])
    }

    @Test func onlyAChildChipKeepsItsPortraitAndItsKeyStaysOpaque() {
        let list = Self.result(#"[{"key":"all","label":"All","color":null,"photoUrl":"/api/photos/pho_ffffffffffffffffffffffffffffffff"},{"key":"teach","label":"I teach","color":0,"photoUrl":"/api/photos/pho_ffffffffffffffffffffffffffffffff"},{"key":"ply_a","label":"Mia","color":2,"photoUrl":"\#(Self.photo)"},{"key":"ply_b","label":"Zed","color":3,"photoUrl":null}]"#)
        let scope = CalendarAgendaScope(list, viewer: "viewer-1")
        #expect(scope.chips.map(\.key) == ["all", "teach", "kid0", "kid1"])
        #expect(scope.chips.map(\.photoUrl) == [nil, nil, Self.photo, nil])
    }

    @Test func aPortraitChangeNeverResetsTheChoiceBecauseTheIdentityIgnoresIt() {
        let with = CalendarAgendaScope(Self.result(#"[{"key":"all","label":"All","color":null},{"key":"me","label":"I play","color":1},{"key":"ply_a","label":"Mia","color":2,"photoUrl":"\#(Self.photo)"}]"#), viewer: "viewer-1")
        let without = CalendarAgendaScope(Self.result(#"[{"key":"all","label":"All","color":null},{"key":"me","label":"I play","color":1},{"key":"ply_a","label":"Mia","color":2}]"#), viewer: "viewer-1")
        #expect(with.signature == without.signature)
        var choice = CalendarChipChoice()
        choice.pick("kid0", in: with)
        #expect(choice.selected(in: without) == "kid0")
    }
}
