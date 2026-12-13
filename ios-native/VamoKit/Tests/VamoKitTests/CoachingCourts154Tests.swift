import Foundation
import Testing
@testable import VamoKit

struct CoachingCourts154Tests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !CoachingCourts154Tests.source("CoachingSettings.swift").isEmpty)) func theCourtRowsAreFreeRowsWithTextActions() {
        let screen = Self.source("CoachingSettings.swift")
        #expect(!screen.isEmpty)
        let rows = screen.components(separatedBy: "private struct CoachingCourtsSection: View {").last?.components(separatedBy: "struct RenameCourtScreen: View {").first ?? ""
        #expect(!rows.contains("EPGroupedCard") && screen.contains("Divider().padding(.leading, 16)"))
        #expect(screen.contains("Button(\"Down\") { move(index, 1) }"))
        #expect(!screen.contains("Button(\"Down\") { move(index, 1) }\n                                .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))"))
        #expect(screen.contains(".foregroundStyle(index == 0 ? SagePaint.secondaryText : EP.ink)"))
        #expect(screen.contains(".background(EP.white, in: Capsule())"))
        #expect(screen.contains(".strokeBorder(index == 0 ? Color.clear : EP.green, lineWidth: 1)"))
        #expect(screen.contains("Text(\"Rename\")") && screen.contains("Button(\"Remove\")"))
        #expect(!screen.contains(".foregroundStyle(EP.green)") && !screen.contains(".foregroundStyle(.red)"))
    }

    @Test(.enabled(if: !CoachingCourts154Tests.source("CoachingSettings.swift").isEmpty)) func theAddCourtControlStartsAsATextButton() {
        let screen = Self.source("CoachingSettings.swift")
        #expect(screen.contains("Button(\"+ Add a court\") { adding = true }"))
        #expect(screen.contains("if adding {"))
        #expect(screen.contains("FormField(\"Add a court\""))
        #expect(screen.contains(".accessibilityIdentifier(\"coaching.courts.add\")"))
    }
}
