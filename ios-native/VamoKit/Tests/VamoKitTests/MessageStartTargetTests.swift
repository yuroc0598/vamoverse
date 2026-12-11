import Foundation
import Testing
@testable import VamoKit

struct MessageStartTargetTests {
    @Test func privateLessonWithABookedPlayerUsesThePlayerForm() {
        let target = MessageStartTarget.input(kind: "private", offeringId: "off_1", bookedPlayerIds: ["ply_1"])
        #expect(target.playerId == "ply_1")
        #expect(target.offeringId == nil)
    }

    @Test func privateLessonWithNoBookedPlayerFallsBackToTheOfferingForm() {
        let target = MessageStartTarget.input(kind: "private", offeringId: "off_1", bookedPlayerIds: [])
        #expect(target.playerId == nil)
        #expect(target.offeringId == "off_1")
    }

    @Test func groupSessionUsesTheOfferingFormEvenWithBookedPlayers() {
        let target = MessageStartTarget.input(kind: "group", offeringId: "off_9", bookedPlayerIds: ["ply_1", "ply_2"])
        #expect(target.playerId == nil)
        #expect(target.offeringId == "off_9")
    }

    @Test func unknownKindUsesTheOfferingForm() {
        let target = MessageStartTarget.input(kind: "camp", offeringId: "off_7", bookedPlayerIds: ["ply_1"])
        #expect(target.playerId == nil)
        #expect(target.offeringId == "off_7")
    }
}
