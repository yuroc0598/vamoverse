import Foundation
import Testing
@testable import VamoKit

struct LearnerHistoryTests {
    @Test func progressShowsForRosterOrHistoryEvenWithoutLevels() {
        let bare = [PlayerProgress.Axis(skill: "forehand", label: "Forehand", tier: nil, tierLabel: "", lessons: 0, lessonsText: "")]
        #expect(!ProgressRadar.showsProgress(axes: bare, hasHistory: false, hasComingUp: false))
        #expect(ProgressRadar.showsProgress(axes: bare, hasHistory: false, hasComingUp: true))
        #expect(ProgressRadar.showsProgress(axes: bare, hasHistory: true, hasComingUp: false))
        let leveled = [PlayerProgress.Axis(skill: "forehand", label: "Forehand", tier: 3, tierLabel: "", lessons: 0, lessonsText: "")]
        #expect(ProgressRadar.showsProgress(axes: leveled, hasHistory: false, hasComingUp: false))
    }
    @Test func theCommandAndInputUseTheContractNames() throws {
        #expect(Call<LessonsHistoryInput, Page<LessonHistoryRow>>.listLessons.operation.name == "listLessons")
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
        for token in ["struct MyPageHistorySection: View {", "if let playerId = session.account?.playerId {\n            LearnerHistorySection(playerId: playerId, person: session.account?.displayName ?? \"\")", "struct PlayerProgressSection: View {", "try await session.api.run(.getProgress, ProgressInput(playerId: playerId))", "ProgressRadarView(axes: progress.axes)", "struct LearnerHistorySection: View {", "try await api.run(.listLessons, LessonsHistoryInput(playerId: playerId))", "if let rows {", "if rows.isEmpty {", "Text(\"No past lessons yet.\")",
                      "LessonHistoryRowView(row: row, person: person)", "LessonHistoryListScreen(rows: rows ?? [], person: person).sagePush()", "LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush()",
                      "KindStyle(LessonGlyph.styleKey(kind: row.kind, isEvent: false)).icon",
                      ".navigationDestination(item: $selected)", ".navigationDestination(isPresented: $showAll)", ".task(id: \"\\(playerId)#\\(tick + retry)\") {", "history.retry", "progress.retry", "history.loading", "progress.loading"] {
            #expect(lesson.contains(token), "\(token)")
        }
        #expect(!lesson.contains("toasts.error(error)"), "a refused learner read hides the optional section instead of erroring")
    }

    @Test(.enabled(if: !LearnerHistoryTests.source("LessonDetailScreen.swift").isEmpty)) func theHistoryRowKeepsItsWhoIdentifierOnTheTintedIcon() {
        let lesson = Self.source("LessonDetailScreen.swift")
        #expect(lesson.contains(".accessibilityIdentifier(\"calendar.gridWho.history\")"), "R11: the history row carries its own per-screen who id")
    }

    @Test(.enabled(if: !LearnerHistoryTests.source("MyPageScreen.swift").isEmpty)) func thePlayerPageAndTheGuardianChildPaneMountOnlyTheirOwnHistory() {
        let my = Self.source("MyPageScreen.swift")
        #expect(my.contains("if hasLearner {") && my.contains("navigator.open(.myProgress"), "frame 42 reaches the Progress screen for learners only")
        let progress = Self.source("PlayerProgressScreen.swift")
        #expect(progress.contains("ProgressRadarView(axes: axes)") && progress.contains("LessonHistorySection(rows:"), "frame 42 Progress screen shows radar then history")
        #expect(progress.contains("try await session.api.run(.getProgress, ProgressInput(playerId:") && progress.contains("try await session.api.run(.listLessons, LessonsHistoryInput(playerId:"), "frame 42 Progress screen loads its own player only")
        let lesson = Self.source("LessonDetailScreen.swift")
        #expect(lesson.contains("if let playerId = session.account?.playerId {\n            LearnerHistorySection(playerId: playerId, person: session.account?.displayName ?? \"\")"), "frame 42 history gates only on the account playerId, never on provider")
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("JuniorSection(junior: junior, tick: sectionTick"), "frame 41 mounts one child block")
        #expect(family.contains("LearnerHistorySection(playerId: junior.id, person: junior.displayName, tick: tick)"), "frame 41 history is the shared section")
        #expect(!family.contains("PlayerProgressSection(playerId: junior.id"), "frame 41 mounts one radar (no second radar)")
        #expect(family.components(separatedBy: "LearnerHistorySection(playerId: junior.id").count - 1 == 1, "frame 41 mounts one history section")
        #expect(!my.contains("LessonsHistoryInput(playerId:") && !family.contains("LessonsHistoryInput(playerId:"), "the mounts pass ids; only the section calls the command")
    }
}
