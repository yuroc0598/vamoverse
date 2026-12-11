import Testing
import Foundation
@testable import VamoKit

struct EventPhotoTests {
    @Test func tolerantDecodeKeepsRows() {
        let full = try! JSONDecoder().decode(EventPhoto.self, from: Data(#"{"id": "p1", "imageUrl": "https://x/y.jpg", "caption": "Drills"}"#.utf8))
        #expect(full.id == "p1")
        #expect(full.imageUrl == "https://x/y.jpg")
        #expect(full.caption == "Drills")
        let bare = try! JSONDecoder().decode(EventPhoto.self, from: Data(#"{}"#.utf8))
        #expect(bare.imageUrl == nil)
        #expect(bare.caption == nil)
        let wrongTypes = try! JSONDecoder().decode(EventPhoto.self, from: Data(#"{"id": 7, "imageUrl": 7}"#.utf8))
        #expect(wrongTypes.imageUrl == nil)
    }
}
