import Foundation
import Testing
@testable import VamoKit

struct ProgressRadarTests {
    private static let json = """
    {"title":"Progress","axes":[
      {"skill":"forehand","label":"Forehand","tier":4,"tierLabel":"Strong","setBy":{"name":"Alex"},"setAt":"2026-11-20T00:00:00.000Z","setByText":"Set by Alex","lessons":8,"lessonsText":"8 lessons"},
      {"skill":"backhand","label":"Backhand","tier":3,"tierLabel":"Solid","setBy":null,"setAt":null,"setByText":null,"lessons":4,"lessonsText":"4 lessons"},
      {"skill":"serve","label":"Serve","tier":3,"tierLabel":"Solid","setBy":null,"setAt":null,"setByText":null,"lessons":6,"lessonsText":"6 lessons"},
      {"skill":"return","label":"Return","tier":null,"tierLabel":"No level yet","setBy":null,"setAt":null,"setByText":null,"lessons":0,"lessonsText":"No lessons yet"}],
     "tiers":[{"tier":1,"label":"Beginner"},{"tier":2,"label":"Developing"},{"tier":3,"label":"Solid"},{"tier":4,"label":"Strong"},{"tier":5,"label":"Expert"}],"canSetLevel":true}
    """

    private static func progress() throws -> PlayerProgress { try VamoJSON.decoder().decode(PlayerProgress.self, from: Data(json.utf8)) }

    @Test func theExistingProgressShapeDecodesWithLessonCountsAndTheCoachFlag() throws {
        let p = try Self.progress()
        #expect(p.axes.count == 4 && p.axes[0].lessons == 8 && p.axes[2].lessonsText == "6 lessons" && p.axes[3].tier == nil && p.tiers.count == 5 && p.canSetLevel)
        #expect(ProgressRadar.lessonsLine(p.axes[0]) == "8 lessons" && ProgressRadar.lessonsLine(p.axes[3]) == nil)
        #expect(ProgressRadar.lessonsLine(p.axes[0], hitting: true) == "8 sessions")
        #expect(ProgressRadar.accessibilitySummary(p.axes, hitting: true).hasSuffix("Return, no level yet, No sessions yet"))
        #expect(Call<ProgressInput, PlayerProgress>.getProgress.operation.name == "getProgress" && Call<ProgressSetLevelInput, PlayerProgress>.setProgressLevel.operation.name == "setProgressLevel")
        let keys = Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(ProgressSetLevelInput(playerId: "p", skill: "serve", tier: 4))) as? [String: Any] ?? [:]).keys)
        #expect(keys == ["playerId", "skill", "tier"])
    }

    @Test func theRadarStartsAtTheTopGoesClockwiseAndMapsTiersOverFiveRings() {
        let top = ProgressRadar.point(index: 0, count: 8, fraction: 1, radius: 100, centerX: 0, centerY: 0)
        #expect(abs(top.x) < 0.0001 && abs(top.y + 100) < 0.0001)
        let right = ProgressRadar.point(index: 2, count: 8, fraction: 1, radius: 100, centerX: 0, centerY: 0)
        #expect(abs(right.x - 100) < 0.0001 && abs(right.y) < 0.0001, "the third of eight axes points right")
        let half = ProgressRadar.point(index: 4, count: 8, fraction: 0.5, radius: 100, centerX: 10, centerY: 20)
        #expect(abs(half.x - 10) < 0.0001 && abs(half.y - 70) < 0.0001)
        #expect(ProgressRadar.fraction(tier: nil) == 0 && ProgressRadar.fraction(tier: 5) == 1 && ProgressRadar.fraction(tier: 3) == 0.6 && ProgressRadar.fraction(tier: 9) == 1 && ProgressRadar.fraction(tier: -1) == 0)
    }

    @Test func theLabelsAndTheAccessibilitySummaryCarryTierAndLessonCounts() throws {
        let p = try Self.progress()
        #expect(ProgressRadar.heading(p.axes[0]) == "Forehand 4" && ProgressRadar.heading(p.axes[3]) == "Return")
        #expect(ProgressRadar.accessibilitySummary(p.axes).hasPrefix("Forehand, level 4, 8 lessons; Backhand, level 3, 4 lessons;") && ProgressRadar.accessibilitySummary(p.axes).hasSuffix("Return, no level yet, No lessons yet"))
        #expect(ProgressRadar.sectionTitle == "PROGRESS" && ProgressRadar.setLevelsTitle == "Set levels")
    }

    @Test func theRadarShowsOnlyWhenThereIsAnyLevelOrLessonAtAll() throws {
        let empty = [PlayerProgress.Axis(skill: "serve", label: "Serve", tier: nil, tierLabel: "No level yet", lessons: 0, lessonsText: "No lessons yet")]
        let full = try Self.progress().axes
        #expect(!ProgressRadar.hasAnyLevel(empty) && ProgressRadar.hasAnyLevel(full))
        let counted = [PlayerProgress.Axis(skill: "serve", label: "Serve", tier: nil, tierLabel: "No level yet", lessons: 1, lessonsText: "1 lesson")]
        #expect(ProgressRadar.hasAnyLevel(counted))
    }

    @Test func theOptionalPrepaidReadDecodesAndAnOlderStudentWithoutItStillDecodes() throws {
        let base = #"{"playerId":"pl","playerName":"Maya Chen","photoUrl":null,"junior":false,"contactName":"Maya Chen","notes":null,"lessons":[],"camps":[],"campsTitle":null,"paid":null,"whoText":null,"lastSessionAt":null,"notPaid":null,"threadTarget":null,"comingUp":null"#
        let withPrepaid = base + #","prepaid":{"title":"Prepaid","rows":[{"id":"pur_1","label":"Private lessons · 60 min","kinds":["private"],"durationMinutes":60,"left":6,"of":10,"text":"6 of 10 left","useByText":"Use by Dec 20, 2026","expiresAt":"2026-12-21T07:59:59.000Z"},{"id":"pur_2","label":"Group lessons","kinds":["group"],"durationMinutes":null,"left":2,"of":5,"text":"2 of 5 left","useByText":null,"expiresAt":null}]}}"#
        let decoded = try VamoJSON.decoder().decode(ClientDetail.self, from: Data(withPrepaid.utf8))
        #expect(decoded.prepaid?.title == "Prepaid" && decoded.prepaid?.rows.count == 2 && decoded.prepaid?.rows[0].text == "6 of 10 left" && decoded.prepaid?.rows[1].useByText == nil)
        let old = try VamoJSON.decoder().decode(ClientDetail.self, from: Data((base + "}").utf8))
        #expect(old.prepaid == nil)
        let none = try VamoJSON.decoder().decode(ClientDetail.self, from: Data((base + #","prepaid":null}"#).utf8))
        #expect(none.prepaid == nil)
    }

    private static func recorded(_ name: String) -> Data? {
        if let dir = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] { return try? Data(contentsOf: URL(fileURLWithPath: dir).appendingPathComponent(name)) }
        return try? Data(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures").appendingPathComponent(name))
    }

    @Test(.enabled(if: ProgressRadarTests.recorded("clients.get.coach.prepaid.json") != nil), arguments: ["clients.get.coach.prepaid.json", "clients.get.coach.prepaid.child.json"])
    func theRecordedPrepaidFixturesDecodeThroughTheStudentModel(_ file: String) throws {
        let student: ClientDetail = try APIClient.decode(try #require(Self.recorded(file)), status: 200, label: "fixture")
        let prepaid = try #require(student.prepaid)
        #expect(prepaid.title == "Prepaid" && !prepaid.rows.isEmpty && prepaid.rows.allSatisfy { $0.left > 0 && $0.left <= $0.of && !$0.text.isEmpty })
        if file.contains("child") { #expect(prepaid.rows.count == 1 && prepaid.rows[0].useByText == nil && prepaid.rows[0].expiresAt == nil) } else { #expect(prepaid.rows.count == 2 && prepaid.rows[0].useByText != nil && prepaid.rows[0].expiresAt != nil) }
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !ProgressRadarTests.source("ProgressRadarView.swift").isEmpty)) func theStudentShowsTheRadarAndSetLevelsOnlyForAProviderAndRefreshesAfterLessonWrites() {
        let student = Self.source("StudentScreen.swift")
        for token in ["if let prepaid = student.prepaid, !prepaid.rows.isEmpty {", "PrepaidRowsView(prepaid: prepaid, showUseBy: false)", "try await api.run(.getProgress, ProgressInput(playerId: playerId))", "if let progress = data.progress, ProgressRadar.showsProgress(axes: progress.axes, hasHistory: !(student.history?.isEmpty ?? true), hasComingUp: student.comingUp != nil) {", "if progress.canSetLevel {", "changed: { _ in Task { await reload() } }", ".accessibilityIdentifier(\"student.setLevels\")"] {
            #expect(student.contains(token), "\(token)")
        }
        let view = Self.source("ProgressRadarView.swift")
        #expect(view.contains("context.fill(shape, with: .color(EP.radarFill))") && view.contains("context.stroke(shape, with: .color(EP.green), lineWidth: 2)"), "uniform light polygon fill plus #4f7463 outline (frames 35/126)")
        #expect(view.contains("dot.addArc(center: CGPoint(x: p.x, y: p.y), radius: 3") && !view.contains("tintMint"), "dark vertex dots, no mint highlight (frames 35/126)")
        #expect(view.contains("try await session.api.run(.setProgressLevel, ProgressSetLevelInput(playerId: playerId, skill: skill, tier: tier))") && view.contains(".disabled(busy || !progress.canSetLevel)"))
        let lesson = Self.source("LessonDetailScreen.swift")
        #expect(lesson.contains("refresh: true, { () async throws(APIError) in\n            try await session.api.run(.setLessonSkills") && lesson.contains("refresh: true, { () async throws(APIError) in\n            try await session.api.run(.setLessonLevel"), "tagging a skill or setting a level refreshes the Student radar and history behind it")
    }
}
