import Foundation
import Testing
@testable import VamoKit

struct SetupNextTests {
    private func rows(parent: Bool, plays: Bool, goals: [String] = [], kids: [String] = []) -> [String] {
        SetupNext(userId: "usr_1", parent: parent, plays: plays, goals: goals, kids: kids).rows.map(\.rawValue)
    }

    @Test func eachRoleAndGoalHasItsRowsInTheDrawnOrder() {
        let people = SetupNext.meetPeople, compete = SetupNext.compete
        #expect(rows(parent: true, plays: false) == ["coaches", "camps"])
        #expect(rows(parent: false, plays: true) == ["coaches", "groups"])
        #expect(rows(parent: false, plays: true, goals: [compete, people]) == ["coaches", "players", "tournaments", "groups"])
        #expect(rows(parent: true, plays: true, goals: [people]) == ["coaches", "camps", "players", "groups"])
        #expect(rows(parent: true, plays: false, goals: [compete, people]) == ["coaches", "camps"])
        #expect(rows(parent: false, plays: true, goals: ["Get fit", "Join a team"]) == ["coaches", "groups"])
        #expect(rows(parent: false, plays: false).isEmpty)
    }

    @Test func campsNamesTheOnlyChild() {
        func hint(_ kids: [String]) -> String { SetupNext(userId: "usr_1", parent: true, plays: false, goals: [], kids: kids).campsHint }
        #expect(hint(["Ivy Lin"]) == "See camps for Ivy.")
        #expect(hint(["Finn", "Gus"]) == "Explore dates and age groups.")
        #expect(hint([]) == "See camps.")
    }
}
