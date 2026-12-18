import Foundation
import Testing
@testable import VamoKit

// Build-83 reds: the thread-context fields the server sends on list rows must
// survive the MessageThread decode (tolerant: absent keys stay nil/empty).
struct ThreadContextFieldsTests {
    private static let full = """
    {"id":"t1","kind":"offering","title":"Kim Group 7","muted":false,"past":false,"lastMessageMine":false,"photoTiles":[],"unread":0,"needsAction":true,"nextOccurrenceSessionId":"s9","viewerBookingId":"b1","viewerRegistrationId":null,"pairBlocked":true,"people":[{"playerId":"p1","name":"Leo Kim"}]}
    """

    private static let legacy = """
    {"id":"t1","kind":"offering","title":"Kim Group 7","muted":false,"past":false,"lastMessageMine":false,"photoTiles":[],"unread":0}
    """

    @Test func theListDecodeKeepsThreadContextFields() throws {
        let row = try VamoJSON.decoder().decode(MessageThread.self, from: Data(Self.full.utf8))
        #expect(row.needsAction == true)
        #expect(row.nextOccurrenceSessionId == "s9")
        #expect(row.viewerBookingId == "b1")
        #expect(row.viewerRegistrationId == nil)
        #expect(row.pairBlocked == true)
        #expect(row.people.map(\.playerId) == ["p1"])
    }

    @Test func theListDecodeToleratesLegacyRows() throws {
        let row = try VamoJSON.decoder().decode(MessageThread.self, from: Data(Self.legacy.utf8))
        #expect(row.needsAction == false)
        #expect(row.nextOccurrenceSessionId == nil)
        #expect(row.viewerBookingId == nil)
        #expect(row.viewerRegistrationId == nil)
        #expect(row.pairBlocked == nil)
        #expect(row.people.isEmpty)
    }
}
