import Foundation
import Testing
@testable import VamoKit

/// Learner History route (frames 41/42, Snapshot 02): `lessons.history` for the adult player's own lessons or one child.
/// The recorded player/parent fixtures are decoded when present (see UX61SuccessorTests); here the wiring is pinned.
struct LearnerHistoryTests {
    @Test func theCommandAndInputUseTheContractNames() throws {
        #expect(Command<LessonsHistoryInput, LessonsHistory>.lessonsHistory.name == "lessons.history")
        let keys = Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(LessonsHistoryInput(playerId: "pl"))) as? [String: Any] ?? [:]).keys)
        #expect(keys == ["playerId"])
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !LearnerHistoryTests.source("LessonDetailScreen.swift").isEmpty)) func theLearnerSectionReadsOnlyItsOwnPlayerStaysHiddenUntilRowsArriveAndReusesTheSharedRows() {
        let lesson = Self.source("LessonDetailScreen.swift")
        for token in ["struct MyPageHistorySection: View {", "if let playerId = session.account?.playerId {\n            LearnerHistorySection(playerId: playerId)", "struct LearnerHistorySection: View {", "try await api.run(.lessonsHistory, LessonsHistoryInput(playerId: playerId))", "if let rows, !rows.isEmpty {",
                      "LessonHistoryRowView(row: row)", "LessonHistoryListScreen(rows: rows).sagePush()", "LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush()",
                      ".navigationDestination(item: $selected)", ".navigationDestination(isPresented: $showAll)", ".task(id: playerId) {"] {
            #expect(lesson.contains(token), "\(token)")
        }
        #expect(!lesson.contains("toasts.error(error)"), "a refused learner read hides the optional section instead of erroring")
    }

    @Test(.enabled(if: !LearnerHistoryTests.source("MyPageScreen.swift").isEmpty)) func thePlayerPageAndTheGuardianChildPaneMountOnlyTheirOwnHistory() {
        let my = Self.source("MyPageScreen.swift")
        #expect(my.contains("MyPageHistorySection()"), "frame 42 passes no id; the section reads the viewer own player from the session itself")
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("LearnerHistorySection(playerId: junior.id)"), "frame 41 reads that child only")
        #expect(!my.contains("LessonsHistoryInput(playerId:") && !family.contains("LessonsHistoryInput(playerId:"), "the mounts pass ids; only the section calls the command")
    }
}
