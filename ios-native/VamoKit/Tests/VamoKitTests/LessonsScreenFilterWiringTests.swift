import Foundation
import Testing
@testable import VamoKit

struct LessonsScreenFilterWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("LessonsScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: LessonsScreenFilterWiringTests.appSources != nil)) func lessonsFiltersCurrentByTypeAndPastByYearWithChipsOnTheLessonsTabOnly() {
        let screen = Self.source("LessonsScreen.swift")
        #expect(screen.contains("@State private var typeFilter: LessonTypeFilter = .all") && screen.contains("@State private var yearFilter: LessonYearFilter = .all"))
        #expect(screen.contains("if !hitting && !data.current.isEmpty {") && screen.contains("LessonChips(label: LessonFilters.currentGroup, options: LessonTypeFilter.allCases.map { ($0, $0.label) }, selection: $typeFilter, identifier: \"lessons.type\")"))
        #expect(screen.contains("let currentRows = hitting ? data.current : LessonFilters.current(data.current, type: typeFilter)"))
        #expect(screen.contains("if !data.current.isEmpty && currentRows.isEmpty {") && screen.contains("Text(LessonFilters.noCurrent)") && screen.contains("\"lessons.current.empty\""))
        #expect(screen.contains("ForEach(currentRows) { row($0).epRow() }") && screen.contains("ForEach(pastRows) { row($0).epRow() }"))
        #expect(screen.contains("LessonChips(label: LessonFilters.pastGroup, options: [(LessonYearFilter.all, LessonFilters.allYears)] + LessonFilters.years(data.past).map { (LessonYearFilter.year($0), String($0)) }, selection: $yearFilter, identifier: \"lessons.year\")"))
        #expect(screen.contains("let pastRows = hitting ? data.past : LessonFilters.past(data.past, year: yearFilter)") && screen.contains("Text(LessonFilters.noPast)") && screen.contains("\"lessons.past.empty\""))
        #expect(screen.contains("EPChip(title: option.1, selected: on) { selection = option.0 }") && screen.contains(".accessibilityLabel(label)") && screen.contains("minHeight: 44"))
    }

    @Test(.enabled(if: LessonsScreenFilterWiringTests.appSources != nil)) func theOldDestinationsAndOrderAreUntouched() {
        let screen = Self.source("LessonsScreen.swift")
        let when = screen.range(of: "Text(\"When and where\")")
        let current = screen.range(of: "Text(\"Current\")")
        let tools = screen.range(of: "me.packages")
        let past = screen.range(of: "Text(\"Past\")")
        let add = screen.range(of: "offerings.add")
        #expect(when != nil && current != nil && tools != nil && past != nil && add != nil)
        #expect(when!.lowerBound < current!.lowerBound && current!.lowerBound < tools!.lowerBound && tools!.lowerBound < past!.lowerBound && past!.lowerBound < add!.lowerBound)
        #expect(screen.contains("NavigationLink(value: item.isEvent ? AppLink.manageEvent(id: item.id) : AppLink.offering(id: item.id))") && screen.contains("LessonPriceSheet(item: item)"))
        #expect(screen.contains("Text(\"Nothing yet.\")") && screen.contains("\"lessons.empty\""))
    }
}
