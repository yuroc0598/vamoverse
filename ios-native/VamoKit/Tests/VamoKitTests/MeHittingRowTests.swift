import Foundation
import Testing
@testable import VamoKit

struct MeHittingRowTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func aCoachOnlyRoleKeepsLessonsAndAHittingOnlyRoleShowsOneLessonsRow() {
        #expect(!MeLayout.hittingStandsAlone(visibleKeys: ["money", "lessons", "students"]), "coach only: Lessons is the lessons row")
        #expect(MeLayout.hittingStandsAlone(visibleKeys: ["money", "hitting"]), "hitting only: the hitting row is shown as Lessons")
    }

    @Test func aDualRoleKeepsTwoDistinctRowsSoTheyAreNeverIdentical() {
        #expect(!MeLayout.hittingStandsAlone(visibleKeys: ["money", "lessons", "hitting", "students"]))
        #expect(!MeLayout.hittingStandsAlone(visibleKeys: []))
        #expect(!MeLayout.hittingStandsAlone(visibleKeys: ["money"]))
    }

    @Test(.enabled(if: MeHittingRowTests.appSources != nil)) func theMePageShowsPlayersAndHittingPricesForHittingOnlyFromTheServerAnswer() {
        let profile = Self.source("MeProfile.swift")
        #expect(profile.contains("let hittingOnly = extras?.settings.map { !$0.offersCoaching } ?? false"))
        #expect(profile.contains("let title = hittingOnly ? \"Players\" : \"Students\""))
        #expect(profile.contains("hittingOnly ? \"No players yet\" : \"No students yet\""))
        #expect(Self.source("EditProfileScreen.swift").contains("data.settings?.offersCoaching == true ? \"Lessons and prices\" : \"Hitting and prices\""))
    }
}
