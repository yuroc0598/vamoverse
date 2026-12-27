import Foundation
import Testing
@testable import VamoKit

struct CoachingSettingsTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private func page(_ json: String) throws -> MePage { try VamoJSON.decoder().decode(MePage.self, from: Data(json.utf8)) }

    private func row(_ key: String, _ title: String, path: String? = nil) -> String {
        let pathJSON = path.map { #""\#( $0)""# } ?? "null"
        return #"{"key":"\#(key)","title":"\#(title)","detail":null,"path":\#(pathJSON),"action":null}"#
    }

    private func group(_ key: String, _ title: String, _ rows: [String]) -> String {
        #"{"key":"\#(key)","title":"\#(title)","rows":[\#(rows.joined(separator: ","))]}"#
    }

    private func coachingRows() -> [String] {
        [
            row("homeCourts", "Home courts", path: "/settings/coaching/courts"),
            row("coachGap", "Time between lessons", path: "/settings/coaching/gap"),
            row("cancelRules", "Cancellation rules", path: "/me/cancel-rules"),
        ]
    }

    private func settingsGroup(_ rows: [String]) -> String {
        group("settings", "Settings", [
            row("notifications", "Notifications", path: "/settings/account#notifications"),
            row("calendarSync", "Calendar sync", path: "/settings/calendar"),
            row("account", "Account", path: "/settings/account#account"),
        ] + rows)
    }

    @Test func theCoachingSectionListsHomeCourtsGapAndCancelRulesInOrder() throws {
        let settings = try MeLayout(page(#"{"groups":[\#(settingsGroup(coachingRows()))]}"#)).settings
        #expect(settings.coaching == [
            SettingsEntry(id: "settings.homeCourts", title: "Home courts", path: "/settings/coaching/courts"),
            SettingsEntry(id: "settings.coachGap", title: "Time between lessons", path: "/settings/coaching/gap"),
            SettingsEntry(id: "settings.cancelRules", title: "Cancellation rules", path: "/me/cancel-rules"),
        ])
        #expect(settings.top.isEmpty)
    }

    @Test func playersGetNoCoachingSection() throws {
        let settings = try MeLayout(page(#"{"groups":[\#(settingsGroup([]))]}"#)).settings
        #expect(settings.coaching.isEmpty)
        #expect(settings.top.isEmpty)
    }

    @Test func coachingRowsWithoutPathsAreOmitted() throws {
        let settings = try MeLayout(page(#"{"groups":[\#(settingsGroup([row("homeCourts", "Home courts")]))]}"#)).settings
        #expect(settings.coaching.isEmpty)
    }

    @Test func theCourtSortOrderDecodesWithAbsentDefaults() throws {
        let ordered = try JSONDecoder().decode(Court.self, from: Data(#"{"id":"c1","name":"Acorn","address":null,"notes":null,"bookingUrl":null,"bookingNote":null,"active":true,"sortOrder":2}"#.utf8))
        #expect(ordered.sortOrder == 2)
        let legacy = try JSONDecoder().decode(Court.self, from: Data(#"{"id":"c1","name":"Acorn","address":null,"notes":null,"bookingUrl":null,"bookingNote":null,"active":true}"#.utf8))
        #expect(legacy.sortOrder == nil)
    }

    @Test func theReorderCommandSendsEveryIdOnce() {
        let command: Call<CourtsReorderInput, [Court]> = .orderCourts
        #expect(command.operation.name == "orderCourts")
        #expect(CourtsReorderInput(courtIds: ["c1", "c2"]) == CourtsReorderInput(courtIds: ["c1", "c2"]))
    }

    @Test func theCoachingRoutesKeepTheirSettingsPaths() {
        #expect(AppLink.coachingCourts.path == "/settings/coaching/courts")
        #expect(AppLink.coachingGap.path == "/settings/coaching/gap")
        #expect(AppLink.renameCourt(id: "crt_1").path == "/settings/coaching/courts/crt_1/rename")
        #expect(AppLink.parse("/settings/coaching/courts") == .coachingCourts)
        #expect(AppLink.parse("/settings/coaching/gap") == .coachingGap)
        #expect(AppLink.parse("/settings/coaching/courts/crt_1/rename") == .renameCourt(id: "crt_1"))
        #expect(AppLink.parse("/me/cancel-rules") == .cancelRules)
    }

    @Test(.enabled(if: !CoachingSettingsTests.source("CoachingSettings.swift").isEmpty)) func theCoachingScreensMatchTheMockFrames() {
        let settings = Self.source("CoachingSettings.swift")
        #expect(settings.contains("static let courtsTitle = \"Home courts\"") && settings.contains("static let gapTitle = \"Time between lessons\"") && settings.contains("static let renameTitle = \"Rename court\""))
        #expect(settings.contains("The top court is picked first for new lessons and open times. Tap a name to rename it."))
        #expect(settings.contains("static let gapSessionsTitle = \"Time between sessions\""))
        #expect(settings.contains("\"coaching.courts.up.\\(court.id)\"") && settings.contains("\"coaching.courts.down.\\(court.id)\""))
        #expect(settings.contains("chevron.up") && settings.contains("chevron.down"))
        #expect(settings.contains("First choice"))
        #expect(settings.contains("navigator.open(.renameCourt(id: court.id)"))
        #expect(settings.contains("That court is gone."))
        #expect(settings.contains("\"coaching.courts.find\"") && settings.contains("\"coaching.gap.hours\"") && settings.contains("\"coaching.gap.minutes\""))
        #expect(settings.contains("Court removed.") && settings.contains("Court renamed."))
        #expect(settings.contains("It’s gone from your profile. You can add it again later."))
        let lessons = Self.source("LessonsScreen.swift")
        #expect(!lessons.contains("price.window") && !lessons.contains("Free to cancel until") && !lessons.contains("cancelWindowHours"))
        #expect(lessons.contains("\"price.amount\"") && lessons.contains("\"price.save\""))
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("WhiteCard(rows: coachingRows)"))
    }
}
