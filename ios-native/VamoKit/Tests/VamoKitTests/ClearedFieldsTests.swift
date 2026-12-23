import Foundation
import Testing
@testable import VamoKit

struct ClearedFieldsTests {
    @Test func anEmptyNoteAboutAClientIsSentAsNull() throws {
        let body = String(decoding: try VamoJSON.encoder().encode(ClientNotesInput(playerId: "ply_1", note: nil)), as: UTF8.self)
        #expect(body.contains(#""note":null"#))
    }
}
