import Foundation
import Testing
@testable import VamoKit

struct AvailabilityBookLevelTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("AvailabilityBookScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: AvailabilityBookLevelTests.appSources != nil)) func theServerSentenceOpensTheLevelQuestion() throws {
        let screen = Self.source("AvailabilityBookScreen.swift")
        try #require(!screen.isEmpty)
        #expect(screen.contains(#"error.reason == "rating_or_tier_missing""#), "the missing-level answer is caught, not toasted as a dead end")
        #expect(screen.contains("addingLevel = player"), "the answer opens the level question for that player")
    }

    @Test(.enabled(if: AvailabilityBookLevelTests.appSources != nil)) func theWhoStepAsksInlineForThePickedPlayer() throws {
        let screen = Self.source("AvailabilityBookScreen.swift")
        try #require(!screen.isEmpty)
        #expect(screen.contains(#"levelGate("addForPlayer""#), "the picked player without a level is named inline")
        #expect(screen.contains(#".accessibilityIdentifier("book.addLevel")"#), "one Add-it button opens the question")
    }

    @Test(.enabled(if: AvailabilityBookLevelTests.appSources != nil)) func theAnswerRefreshesThePlayers() throws {
        let screen = Self.source("AvailabilityBookScreen.swift")
        try #require(!screen.isEmpty)
        #expect(screen.contains("PlayerProfileForm(player:"), "the question is the same level form as on a class")
        #expect(screen.contains("await refreshPlayers()"), "saving re-reads the players so booking can go on")
    }
}
