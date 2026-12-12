import Foundation
import Testing
@testable import VamoKit

struct AvailabilityBookStripTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !AvailabilityBookStripTests.source("AvailabilityBookScreen.swift").isEmpty)) func theStripDayCellsAreTwoLineGrayWhenUnselected() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains("Text(day.topLabel).font(.caption2.weight(.semibold))"))
        #expect(screen.contains("Text(\"\\(day.dayNumber)\").font(.footnote.weight(.bold))"))
        #expect(screen.contains(".frame(width: 46, height: 52)"))
        #expect(screen.contains(".foregroundStyle(on ? EP.white : SagePaint.secondaryText)"))
    }
}
