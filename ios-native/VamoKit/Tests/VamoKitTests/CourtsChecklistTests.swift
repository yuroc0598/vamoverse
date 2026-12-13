import Foundation
import Testing
@testable import VamoKit

struct CourtsChecklistTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: !CourtsChecklistTests.source("SettingsScreens.swift").isEmpty)) func theCourtsCardIsAChecklistWithABlankAddFieldAndAnOutlineAddButton() {
        let settings = Self.source("SettingsScreens.swift")
        let courts = Self.section(of: settings, from: "private struct CourtsSection: View {", to: "private struct SafetySection: View {")
        #expect(!courts.isEmpty)
        #expect(courts.contains("\"courts.check.\\(court.id)\"") && courts.contains("setActive(court, !(court.active ?? true))"))
        #expect(courts.contains("EPGroupedCard") && courts.contains("EPCardDivider()"))
        #expect(courts.contains(".fill(EP.white)") && courts.contains("if court.active ?? true"))
        #expect(courts.contains("\"Add a court\"") && courts.contains("FormField(\"Add a court\", text: $name, identifier: \"courts.name\", boxed: true"))
        #expect(courts.contains("Button(\"Add court\", action: add)") && courts.contains(".buttonStyle(EPButtonStyle(role: .outlined))"))
        #expect(!courts.contains("@State private var adding") && !courts.contains("if adding {") && !courts.contains("\"courts.cancel\""))
    }
}
