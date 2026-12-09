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

    @Test(.enabled(if: MeHittingRowTests.appSources != nil)) func theRootDerivesTheRowFromTheVisibleKeysAndNotFromTheRole() {
        let me = Self.source("MeScreen.swift")
        #expect(me.contains("MeLayout.hittingStandsAlone(visibleKeys: layout.rootBlocks.flatMap(\\.rows).map(\\.key).filter { !Self.leftOffRoot.contains($0) })"))
        #expect(me.contains("MeRow(row: row, hub: true, hittingAlone: hittingAlone)") && me.contains("if row.key == \"hitting\" && hittingAlone {"))
        let look = Self.source("MeLook.swift")
        #expect(look.contains("case \"lessons\": \"tennis.racket\"") && look.contains("case \"hitting\": \"figure.tennis\"") && look.contains("static let lessons = \"tennis.racket\""))
        #expect(!me.contains("row.key == \"hitting\" ? \"Lessons\" : row.title"), "no broad role-based rename")
    }
}
