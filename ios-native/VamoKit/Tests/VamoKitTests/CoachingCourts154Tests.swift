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
        let rows = screen.components(separatedBy: "private struct CourtRow: View {").last?.components(separatedBy: "struct RenameCourtScreen: View {").first ?? ""
        #expect(screen.contains("WhiteCard(rows:") && screen.contains("dividerLeading: 16"))
        #expect(rows.contains("Image(systemName: \"chevron.up\")") && rows.contains("Image(systemName: \"chevron.down\")"))
        #expect(rows.contains(".frame(width: 44, height: 44)"))
        #expect(rows.contains(".foregroundStyle(index == 0 ? EP.hairline : EP.ink)"))
        #expect(rows.contains("First choice"))
        #expect(rows.contains("DragGesture(minimumDistance: 8)"))
        #expect(screen.contains("Tap a name to rename it") && screen.contains("RenameCourtScreen"))
        let swipe = Self.source("CourtSwipeRow.swift")
        #expect(swipe.contains("actionLabel: \"Remove\"") && swipe.contains("backLabel: \"Keep\""))
        #expect(swipe.contains("removeMessage: String = \"It comes off"))
        #expect(!screen.contains("Button(\"Up\")") && !screen.contains("Button(\"Down\")"))
    }

    @Test(.enabled(if: !CoachingCourts154Tests.source("CoachingSettings.swift").isEmpty)) func theAddCourtControlStartsAsATextButton() {
        let screen = Self.source("CoachingSettings.swift")
        #expect(screen.contains("Button(\"+ Add a court\") { finding = true }"))
        #expect(screen.contains(".buttonStyle(EPButtonStyle(role: .primary))"))
        #expect(screen.contains("FindCourtSheet(scope: \"coaching\""))
        #expect(screen.contains(".accessibilityIdentifier(\"coaching.courts.find\")"))
    }
}
