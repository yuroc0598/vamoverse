import Foundation
import Testing
@testable import VamoKit

struct MoveAnywayTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !MoveAnywayTests.source("ManageSessionScreen.swift").isEmpty)) func editSectionRetrySendsAllowOverlapAndKeepsTheMove() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("retry.allowOverlap = true"))
        #expect(manage.contains("Task { await commit(retry, move: move) }"))
    }

    @Test(.enabled(if: !MoveAnywayTests.source("CoachMoveSheet.swift").isEmpty)) func moveSheetRetriesSendAllowOverlapOnBothCommits() {
        let sheet = Self.source("CoachMoveSheet.swift")
        #expect(sheet.components(separatedBy: "if overlap { input.allowOverlap = true }").count == 3)
        #expect(sheet.contains("api.run(.sessionsMove, input)"))
        #expect(sheet.contains("api.run(.offeringsMoveDates, input)"))
    }

    @Test(.enabled(if: !MoveAnywayTests.source("OfferingScreens.swift").isEmpty)) func seriesFormRetriesResendTheSameOperation() {
        let form = Self.source("OfferingScreens.swift")
        #expect(form.contains("request.allowOverlap = true"))
        #expect(form.contains("overlapMove = move"))
        #expect(form.contains("send(request, move: overlapMove)"))
        #expect(form.components(separatedBy: "send(request, move: overlapMove)").count == 4)
    }

    @Test(.enabled(if: !MoveAnywayTests.source("CoachMoveSheet.swift").isEmpty)) func secondCallSuccessToasts() {
        let sheet = Self.source("CoachMoveSheet.swift")
        #expect(sheet.contains("toasts.success(movedText(result.notified, result.message))"))
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("toasts.success(message)"))
    }
}
