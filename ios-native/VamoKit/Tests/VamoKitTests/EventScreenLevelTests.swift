import Foundation
import Testing
@testable import VamoKit

struct EventScreenLevelTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("EventScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: EventScreenLevelTests.appSources != nil)) func theMissingLevelOpensTheQuestion() throws {
        let screen = Self.source("EventScreens.swift")
        try #require(!screen.isEmpty)
        #expect(screen.contains(#"page.viewer.reason == "rating_or_tier_missing""#), "the button only shows for the missing level, never for a closed camp")
        #expect(screen.contains(#".accessibilityIdentifier("event.addLevel")"#), "one Add-it button under the sentence")
        #expect(screen.contains("$0.playerId == session.account?.playerId"), "only the viewer's own row gets the button")
        #expect(screen.contains("PlayerProfileForm(player: player) { addingLevel = nil; await reload() }"), "saving re-reads the page so Register appears")
    }
}
