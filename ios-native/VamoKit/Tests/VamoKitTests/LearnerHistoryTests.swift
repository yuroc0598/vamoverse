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
    @Test func summaryNamesTheHighestAndLowestTierAndTiesFollowTheServerOrder() {
        let axes = [
            PlayerProgress.Axis(skill: "forehand", label: "Forehand", tier: 4, tierLabel: "", lessons: 8, lessonsText: "8 lessons"),
            PlayerProgress.Axis(skill: "mental", label: "Mental", tier: 2, tierLabel: "", lessons: 1, lessonsText: "1 lesson"),
            PlayerProgress.Axis(skill: "serve", label: "Serve", tier: 3, tierLabel: "", lessons: 6, lessonsText: "6 lessons"),
        ]
        let found = ProgressRadar.summary(axes: axes)
        #expect(found?.strong.skill == "forehand" && found?.weak.skill == "mental")
        #expect(ProgressRadar.summary(axes: []) == nil)
        let untiered = [PlayerProgress.Axis(skill: "forehand", label: "Forehand", tier: nil, tierLabel: "", lessons: 2, lessonsText: "2 lessons")]
        #expect(ProgressRadar.summary(axes: untiered) == nil)
        let tied = [
            PlayerProgress.Axis(skill: "return", label: "Return", tier: 1, tierLabel: "", lessons: 1, lessonsText: ""),
            PlayerProgress.Axis(skill: "strategy", label: "Strategy", tier: 1, tierLabel: "", lessons: 2, lessonsText: ""),
            PlayerProgress.Axis(skill: "forehand", label: "Forehand", tier: 4, tierLabel: "", lessons: 8, lessonsText: ""),
        ]
        #expect(ProgressRadar.summary(axes: tied)?.strong.skill == "forehand" && ProgressRadar.summary(axes: tied)?.weak.skill == "strategy")
        let same = [
            PlayerProgress.Axis(skill: "a", label: "A", tier: 3, tierLabel: "", lessons: 1, lessonsText: ""),
            PlayerProgress.Axis(skill: "b", label: "B", tier: 3, tierLabel: "", lessons: 9, lessonsText: ""),
        ]
        #expect(ProgressRadar.summary(axes: same) == nil)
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

    @Test func theKindPaintMapsRawKindsToTheCalendarKeys() {
        #expect(SessionKindPaint.key(kind: "private") == "lesson" && SessionKindPaint.key(kind: "lesson") == "lesson")
        #expect(SessionKindPaint.key(kind: "group") == "group" && SessionKindPaint.key(kind: "semi_private") == "group" && SessionKindPaint.key(kind: "semi-private") == "group")
        #expect(SessionKindPaint.key(kind: "hitting") == "hitting" && SessionKindPaint.key(kind: "camp") == "camp" && SessionKindPaint.key(kind: "tournament") == "tournament")
        #expect(SessionKindPaint.key(kind: nil) == nil && SessionKindPaint.key(kind: "mystery") == nil)
    }

    @Test(.enabled(if: !LearnerHistoryTests.source("LessonDetailScreen.swift").isEmpty)) func theLearnerSectionReadsOnlyItsOwnPlayerShowsLoadingUntilRowsArriveAndReusesTheSharedRows() throws {
        let lesson = Self.source("LessonDetailScreen.swift")
        for token in ["struct MyPageHistorySection: View {", "if let playerId = session.account?.playerId {\n            LearnerHistorySection(playerId: playerId, person: session.account?.displayName ?? \"\")", "struct PlayerProgressSection: View {", "try await session.api.run(.getProgress, ProgressInput(playerId: playerId))", "ProgressRadarView(axes: progress.axes)", "struct LearnerHistorySection: View {", "try await api.allPages(.listLessons, LessonsHistoryInput(playerId: playerId))", "if let rows {", "if rows.isEmpty {", "Text(\"No past lessons yet.\")",
                      "LessonHistoryRowView(row: row, person: person)", "LessonHistoryListScreen(rows: rows ?? [], person: person).sagePush()", "LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush()",
                      "KindBadge(kind: row.kind)",
                      ".navigationDestination(item: $selected)", ".navigationDestination(isPresented: $showAll)", ".task(id: \"\\(playerId)#\\(tick + retry)\") {", "history.retry", "progress.retry", "history.loading", "progress.loading"] {
            #expect(lesson.contains(token), "\(token)")
        }
        let start = try #require(lesson.range(of: "struct LearnerHistorySection: View {")?.lowerBound)
        let end = try #require(lesson.range(of: "struct LessonHistoryRowView: View {", range: start..<lesson.endIndex)?.lowerBound)
        #expect(!lesson[start..<end].contains("toasts.error"), "a refused learner read hides the optional section instead of erroring")
    }

    @Test(.enabled(if: !LearnerHistoryTests.source("LessonDetailScreen.swift").isEmpty)) func theHistoryRowKeepsItsWhoIdentifierOnTheTintedIcon() {
        let lesson = Self.source("LessonDetailScreen.swift")
        #expect(lesson.contains(".accessibilityIdentifier(\"calendar.gridWho.history\")"), "R11: the history row carries its own per-screen who id")
    }

    @Test(.enabled(if: !LearnerHistoryTests.source("MeProfile.swift").isEmpty)) func theMeEntryAndTheGuardianChildPaneMountOnlyTheirOwnHistory() {
        let my = Self.source("MeProfile.swift")
        #expect(my.contains("if extras?.familyOn == true, !(extras?.juniors.isEmpty ?? true) {") && my.contains("NavigationLink(value: AppLink.myProgress)"), "Me reaches the Progress screen for family players")
        let progress = Self.source("PlayerProgressScreen.swift")
        #expect(progress.contains("ProgressRadarView(axes: shown.axes)") && progress.contains("LessonHistorySection(rows:"), "frame 42 Progress screen shows radar then history")
        #expect(progress.contains("try await session.api.run(.getProgress, ProgressInput(playerId:") && progress.contains("try await session.api.allPages(.listLessons, LessonsHistoryInput(playerId:"), "frame 42 Progress screen loads its own player only")
        let lesson = Self.source("LessonDetailScreen.swift")
        #expect(lesson.contains("if let playerId = session.account?.playerId {\n            LearnerHistorySection(playerId: playerId, person: session.account?.displayName ?? \"\")"), "frame 42 history gates only on the account playerId, never on provider")
        let family = Self.source("FamilyScreen.swift")
        #expect(family.contains("JuniorSection(junior: junior, reload: reload, siblings: juniors"), "frame 41 mounts one child block")
        #expect(!family.contains("LearnerHistorySection(playerId: junior.id"), "frame 41 history moved to the Progress screen")
        #expect(!family.contains("ProgressRadarView(axes:"), "frame 41 mounts no radar")
        #expect(!family.contains("PlayerProgressSection(playerId: junior.id"), "frame 41 mounts one radar (no second radar)")
        #expect(!my.contains("LessonHistoryRowView") && !my.contains("LessonHistorySection"), "Me mounts no history rows")
        #expect(my.contains("let history = extras?.history ?? []") && my.contains("if history.isEmpty { return \"No lessons yet\" }"), "Me reads only the tile fact")
        #expect(!family.contains("LessonsHistoryInput(playerId:"), "the mounts pass ids; only the section calls the command")
    }
}
