import Foundation
import Testing
@testable import VamoKit

struct TodoPersonTests {
    private static func list(_ person: String?) -> TodoList? {
        let extra = person.map { ",\"person\":\($0)" } ?? ""
        let json = """
        {"badge":1,"cards":[{"id":"moved:b1","kind":"moved","text":"Alex moved Leo’s lesson to 6 PM Thu, Dec 3. Can I make it?","detail":null,"badge":true,"path":"/b/b1",
          "actions":[{"key":"ok","label":"OK","style":"primary","command":"bookings.respond","input":{"id":"b1"},"path":null,"confirm":null}]\(extra)}]}
        """
        return try? VamoJSON.decoder().decode(TodoList.self, from: Data(json.utf8))
    }

    @Test func aPersonWithAPhotoAndOneWithoutBothDecode() {
        let withPhoto = Self.list(#"{"name":"Alex","photoUrl":"/api/photos/pho_00000000000000000000000000000001"}"#)
        #expect(withPhoto?.cards.first?.person == TodoList.Person(name: "Alex", photoUrl: "/api/photos/pho_00000000000000000000000000000001"))
        let noPhoto = Self.list(#"{"name":"Dave","photoUrl":null}"#)
        #expect(noPhoto?.cards.first?.person == TodoList.Person(name: "Dave", photoUrl: nil))
        let missingKey = Self.list(#"{"name":"Maya"}"#)
        #expect(missingKey?.cards.first?.person == TodoList.Person(name: "Maya", photoUrl: nil))
    }

    @Test func aMissingNullOrMalformedPersonNeverFailsTheWholeTodoRead() {
        for person in [nil, "null", #""Alex""#, "42", "[]", #"{"photoUrl":"/x"}"#, #"{"name":7,"photoUrl":null}"#, #"{"name":"A","photoUrl":9}"#] {
            let list = Self.list(person)
            #expect(list != nil && list?.cards.count == 1 && list?.cards.first?.person == nil, "\(person ?? "absent")")
            #expect(list?.cards.first?.text.hasSuffix("Can I make it?") == true && list?.cards.first?.actions.first?.label == "OK" && list?.badge == 1)
        }
    }

    @Test func theRestOfTheCardStaysStrictSoARealMalformedCardStillFails() {
        let bad = #"{"badge":1,"cards":[{"id":"x","kind":"moved","detail":null,"badge":true,"path":"/b","actions":[]}]}"#
        #expect((try? VamoJSON.decoder().decode(TodoList.self, from: Data(bad.utf8))) == nil)
    }

    @Test func theExplicitInitializerKeepsTheOldShapeAndDefaultsThePersonToNone() {
        let card = TodoList.Card(id: "a", kind: "pay", text: "t", detail: nil, badge: false, path: "/p", actions: [])
        #expect(card.person == nil && TodoList.Card(id: "a", kind: "pay", text: "t", detail: nil, badge: false, path: "/p", actions: [], person: TodoList.Person(name: "A", photoUrl: nil)).person?.name == "A")
    }
}
