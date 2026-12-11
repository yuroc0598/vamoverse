import Foundation
import Testing
@testable import VamoKit

struct SessionMoveClashTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func clashCopyMatchesTheApprovedMock() {
        #expect(SessionMoveClash.title == "I’m busy then")
        #expect(SessionMoveClash.moveAnyway == "Move anyway")
        #expect(SessionMoveClash.back == "Back")
    }

    @Test func onlyOverlapReasonsCountAsAClash() {
        #expect(SessionMoveClash.isClash(reason: "overlap_booked"))
        #expect(SessionMoveClash.isClash(reason: "overlap_empty"))
        #expect(!SessionMoveClash.isClash(reason: "move_needed"))
        #expect(!SessionMoveClash.isClash(reason: "overlap_event"))
        #expect(!SessionMoveClash.isClash(reason: nil))
        #expect(!SessionMoveClash.isClash(reason: ""))
    }

    @Test(.enabled(if: !SessionMoveClashTests.source("ManageSessionScreen.swift").isEmpty)) func moveClashAsksBusyThenWithMoveAnywayAndBack() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("SessionMoveClash.isClash(reason: error.reason)"))
        #expect(manage.contains(".alert(SessionMoveClash.title, isPresented: Binding { clashMessage != nil }"))
        #expect(manage.contains("Button(SessionMoveClash.moveAnyway)"))
        #expect(manage.contains("Button(SessionMoveClash.back, role: .cancel)"))
        #expect(manage.contains(".accessibilityIdentifier(\"manage.move.anyway\")"))
        #expect(manage.contains("retry.allowOverlap = true"))
        #expect(manage.contains("Task { await commit(retry, move: move) }"))
        #expect(!manage.contains("overlapChoices = error.overlapChoices"))
        #expect(!manage.contains("Save anyway"))
    }
}
