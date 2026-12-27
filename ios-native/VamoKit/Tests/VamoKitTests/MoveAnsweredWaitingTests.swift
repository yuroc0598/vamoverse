import Foundation
import Testing
@testable import VamoKit

struct MoveAnsweredWaitingTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MoveAnswersScreen.swift").path) ? candidate : nil
    }()

    @Test func oneYesWaitsForOthers() {
        #expect(MoveCopy.answeredWaitingLine(kind: "class", pending: 0, yes: ["Lily"], no: [], coachFirst: "Alex") == "You accepted. Alex is told. Waiting for others.")
    }

    @Test func oneNoTellsTheCoach() {
        #expect(MoveCopy.answeredWaitingLine(kind: "class", pending: 0, yes: [], no: ["Lily"], coachFirst: "Alex") == "Declined. Alex was told.")
    }

    @Test func bothYesReadsLikeOne() {
        #expect(MoveCopy.answeredWaitingLine(kind: "class", pending: 0, yes: ["Leo", "Mia"], no: [], coachFirst: "Alex") == "You accepted. Alex is told. Waiting for others.")
    }

    @Test func mixedNamesEachChild() {
        #expect(MoveCopy.answeredWaitingLine(kind: "class", pending: 0, yes: ["Leo"], no: ["Mia"], coachFirst: "Alex") == "You accepted for Leo and declined for Mia. Waiting for others.")
    }

    @Test func openAnswerAndOneOnOneStayQuiet() {
        #expect(MoveCopy.answeredWaitingLine(kind: "class", pending: 1, yes: ["Leo"], no: [], coachFirst: "Alex") == nil)
        #expect(MoveCopy.answeredWaitingLine(kind: "one_on_one", pending: 0, yes: ["Lily"], no: [], coachFirst: "Alex") == nil)
        #expect(MoveCopy.answeredWaitingLine(kind: "class", pending: 0, yes: [], no: [], coachFirst: "Alex") == nil)
    }

    @Test func campDayKeepsItsNoun() {
        #expect(MoveCopy.noun(kind: "camp") == "camp day")
    }

    @Test(.enabled(if: MoveAnsweredWaitingTests.appSources != nil)) func doneBoxShowsLineAndTimes() throws {
        let root = try #require(Self.appSources)
        let screen = try String(contentsOf: root.appendingPathComponent("MoveAnswersScreen.swift"), encoding: .utf8)
        #expect(screen.contains("} else if allAnswered, card.kind != \"one_on_one\", !card.movedDates.isEmpty {"))
        #expect(screen.contains("case (\"open\", _):"))
        #expect(screen.contains("answeredWaitingLine(kind: card.kind, pending: card.pendingPlayers.count,"))
    }
}
