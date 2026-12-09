import Foundation
import Testing
@testable import VamoKit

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

    @Test(.enabled(if: !LearnerHistoryTests.source("LessonDetailScreen.swift").isEmpty)) func theLearnerSectionReadsOnlyItsOwnPlayerShowsLoadingUntilRowsArriveAndReusesTheSharedRows() {
        let lesson = Self.source("LessonDetailScreen.swift")
        for token in ["struct MyPageHistorySection: View {", "if let playerId = session.account?.playerId {\n            LearnerHistorySection(playerId: playerId, person: session.account?.displayName ?? \"\")", "struct PlayerProgressSection: View {", "try await session.api.run(.progressGet, ProgressInput(playerId: playerId))", "ProgressRadarView(axes: progress.axes)", "struct LearnerHistorySection: View {", "try await api.run(.lessonsHistory, LessonsHistoryInput(playerId: playerId))", "if let rows {", "if rows.isEmpty {", "Text(\"No past lessons yet.\")",
                      "LessonHistoryRowView(row: row, person: person)", "LessonHistoryListScreen(rows: rows ?? [], person: person).sagePush()", "LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush()",
                      "Avatar(name: person, photoUrl: row.photoUrl, size: 32)",
                      ".navigationDestination(item: $selected)", ".navigationDestination(isPresented: $showAll)", ".task(id: \"\\(playerId)#\\(tick + retry)\") {", "history.retry", "progress.retry", "history.loading", "progress.loading"] {
            #expect(lesson.contains(token), "\(token)")
        }
        #expect(!lesson.contains("toasts.error(error)"), "a refused learner read hides the optional section instead of erroring")
    }

    @Test(.enabled(if: !LearnerHistoryTests.source("MyPageScreen.swift").isEmpty)) func thePlayerPageAndTheGuardianChildPaneMountOnlyTheirOwnHistory() {
        let my = Self.source("MyPageScreen.swift")
        #expect(my.contains("if hasLearner {") && my.contains("navigator.open(.myProgress"), "frame 42 reaches the Progress screen for learners only")
        let progress = Self.source("PlayerProgressScreen.swift")
        #expect(progress.contains("ProgressRadarView(axes: axes)") && progress.contains("LessonHistorySection(rows:"), "frame 42 Progress screen shows radar then history")
        #expect(progress.contains("try await session.api.run(.progressGet, ProgressInput(playerId:") && progress.contains("try await session.api.run(.lessonsHistory, LessonsHistoryInput(playerId:"), "frame 42 Progress screen loads its own player only")
        let lesson = Self.source("LessonDetailScreen.swift")
        #expect(lesson.contains("if let playerId = session.account?.playerId {\n            LearnerHistorySection(playerId: playerId, person: session.account?.displayName ?? \"\")"), "frame 42 history gates only on the account playerId, never on provider")
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("LearnerHistorySection(playerId: junior.id, person: junior.displayName, tick: sectionTick)"), "frame 41 reads that child only")
        #expect(family.contains("PlayerProgressSection(playerId: junior.id, tick: sectionTick)"), "frame 41 shows that child radar")
        #expect(family.range(of: "LearnerHistorySection(playerId: junior.id, person: junior.displayName, tick: sectionTick)")!.lowerBound < family.range(of: "JuniorSection(junior: junior")!.lowerBound, "frame 41 orders history before the form")
        #expect(!my.contains("LessonsHistoryInput(playerId:") && !family.contains("LessonsHistoryInput(playerId:"), "the mounts pass ids; only the section calls the command")
    }
}
