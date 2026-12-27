import Foundation
import Testing
@testable import VamoKit

struct LessonsBackContrastTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: !LessonsBackContrastTests.source("LessonsScreen.swift").isEmpty)) func theBackTitleIsWhiteOnTheGreenBarWithNoLiquidGlassPill() {
        let screen = Self.source("LessonsScreen.swift")
        let toolbar = Self.section(of: screen, from: "private struct LessonsBackToolbar: ToolbarContent {", to: "\u{0}")
        let body = toolbar.isEmpty ? String(screen[screen.range(of: "private struct LessonsBackToolbar: ToolbarContent {")!.lowerBound...]) : toolbar
        #expect(body.contains(".sharedBackgroundVisibility(.hidden)") && body.contains("#if compiler(>=6.2)") && body.contains("if #available(iOS 26.0, *) {"))
        #expect(body.components(separatedBy: ".sharedBackgroundVisibility(.hidden)").count - 1 == 1)
        #expect(body.contains("HStack(spacing: 8) {\n                Image(systemName: \"chevron.left\").font(.body.weight(.semibold))\n                    .foregroundStyle(EP.text(.primary, on: .green))\n                    .frame(width: 40, height: 40)\n                    .background(Circle().fill(Color.white))\n                Text(title).font(.headline)\n            }\n            .foregroundStyle(EP.text(.primary, on: .green))"))
        #expect(body.contains("Button { dismiss() } label: {") && body.contains("@Environment(\\.dismiss) private var dismiss"))
        #expect(body.contains(".accessibilityLabel(\"Back\")") && body.contains(".accessibilityIdentifier(\"lessons.back\")"))
        #expect(body.components(separatedBy: "ToolbarItem(placement: .topBarLeading)").count - 1 == 2)
    }

    @Test(.enabled(if: !LessonsBackContrastTests.source("LessonsScreen.swift").isEmpty)) func theScreenKeepsItsBarTintHiddenSystemBackAndEmptyPrincipalAndOnlyUsesTheToolbarContent() {
        let screen = Self.source("LessonsScreen.swift")
        #expect(screen.contains(".epNavigationBar()\n        .tint(EP.ink)\n        .navigationTitle(title)\n        .navigationBarTitleDisplayMode(.inline)\n        .navigationBarBackButtonHidden(true)\n        .toolbar {\n            LessonsBackToolbar(title: title)\n            ToolbarItem(placement: .principal) { Text(\"\") }\n        }"))
        #expect(screen.components(separatedBy: "Button { dismiss() } label: {").count - 1 == 1)
    }

    @Test func theTokenPairsAreTheReviewedOnes() {
        #expect(EmeraldPearl.text(.primary, on: .green).hex == 0x1D2124 && EmeraldPearl.text(.primary, on: .white).hex == 0x1D2124)
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.primary, on: .green), over: EmeraldPearl.headerMint) >= 12.9, "Ink on the Header Mint (about 12.9:1) by colour arithmetic only; this is not a mounted measurement")
    }
}
