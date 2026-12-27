import Foundation
import Testing
@testable import VamoKit

struct CalendarRowWrapTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarPalette.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: CalendarRowWrapTests.appSources != nil)) func agendaTitleKeepsTwoLinesWithWordsStacked() {
        let views = Self.source("CalendarAgendaViews.swift")
        let row = views.components(separatedBy: "private var epContent").last ?? ""
        #expect(row.contains("Text(item.title)") && row.contains(".lineLimit(2)") && row.contains(".layoutPriority(1)"))
        #expect(row.contains("VStack(alignment: .trailing"))
    }

    @Test(.enabled(if: CalendarRowWrapTests.appSources != nil)) func nowLineTimeStaysOneLine() {
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("calendar.nowLine") && grid.contains(".lineLimit(1)"))
        #expect(grid.contains("fixedSize(horizontal: true, vertical: false)"))
    }
}
