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
        #expect(sheet.components(separatedBy: "allowOverlap: preview.clashes.isEmpty ? nil : true").count == 3)
        #expect(sheet.contains("api.run(.dayMoveNow, input"))
        #expect(sheet.contains("api.run(.coachMoveNow, input"))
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
        #expect(sheet.contains("onDone(sentToast(preview: preview, moveNow: moveNow, result: result))"))
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("onDone: { toast in") && manage.contains("toasts.success(toast)"))
    }
}
