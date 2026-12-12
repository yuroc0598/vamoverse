import Foundation
import Testing
@testable import VamoKit

struct HistoryRowInsetTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !HistoryRowInsetTests.source("LessonDetailScreen.swift").isEmpty)) func theHistoryRowsPinToSixteenWithHairlineSeparators() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.components(separatedBy: ".listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))").count - 1 == 1)
        #expect(screen.components(separatedBy: ".listRowSeparatorTint(EP.hairline)").count - 1 == 2)
    }
}
