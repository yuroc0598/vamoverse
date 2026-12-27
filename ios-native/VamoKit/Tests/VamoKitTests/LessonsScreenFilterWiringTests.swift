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
        #expect(screen.contains("ForEach(currentRows) { row($0).epRow().listRowSeparator(.hidden).overlay"))
        #expect(screen.contains("ForEach(pastRows) { row($0).epRow().listRowSeparator(.hidden).overlay"))
        #expect(screen.contains("LessonChips(label: LessonFilters.pastGroup, options: [(LessonYearFilter.all, LessonFilters.allYears)] + LessonFilters.years(data.past).map { (LessonYearFilter.year($0), String($0)) }, selection: $yearFilter, identifier: \"lessons.year\")"))
        #expect(screen.contains("let pastRows = hitting ? data.past : LessonFilters.past(data.past, year: yearFilter)") && screen.contains("Text(LessonFilters.noPast)") && screen.contains("\"lessons.past.empty\""))
        #expect(screen.contains("EPChip(title: option.1, selected: on) { selection = option.0 }") && screen.contains(".accessibilityLabel(label)") && screen.contains("minHeight: 44"))
    }

    @Test(.enabled(if: LessonsScreenFilterWiringTests.appSources != nil)) func theOldDestinationsAndOrderAreUntouched() {
        let screen = Self.source("LessonsScreen.swift")
        let current = screen.range(of: "Text(\"Current\")")
        let tools = screen.range(of: "LessonsPacksHost(hittingOnly: hitting)")
        let past = screen.range(of: "Text(\"Past\")")
        #expect(current != nil && tools != nil && past != nil)
        #expect(current!.lowerBound < tools!.lowerBound && tools!.lowerBound < past!.lowerBound, "r7: Current first, then the tools, then Past")
        #expect(!screen.contains("When and where") && !screen.contains("lessons.calendar") && !screen.contains("offerings.add") && !screen.contains("Set when I’m available"), "r7: no availability shortcut and no generic Add on Lessons")
        #expect(screen.contains("NavigationLink(value: item.isEvent ? AppLink.manageEvent(id: item.id) : AppLink.offering(id: item.id))") && screen.contains("LessonPriceSheet(item: item)"))
        #expect(screen.contains("Text(\"Nothing yet.\")") && screen.contains("\"lessons.empty\""))
    }

    @Test(.enabled(if: LessonsScreenFilterWiringTests.appSources != nil)) func r6HeaderChipsSitOnTheGreenHeaderForLessonsOnlyAndBackAndTheHittingRouteAreUnchanged() {
        let screen = Self.source("LessonsScreen.swift")
        #expect(screen.contains("if !hitting && !data.current.isEmpty {\n                    EPScreen(controls: {\n                        LessonChips(label: LessonFilters.currentGroup"), "type chips are the green header controls, Lessons only")
        #expect(screen.contains("} else {\n                    EPScreen { lessonList(data, reload) }"), "Paid hitting and an empty Current keep a plain header with no chips")
        #expect(screen.contains(".epNavigationBar()\n        .tint(EP.ink)\n        .navigationTitle(title)"), "loading and error states keep the header bar and an Ink Back")
        #expect(screen.contains(".navigationBarBackButtonHidden(true)") && screen.contains("Button { dismiss() } label: {") && screen.contains("Text(title).font(.headline)") && screen.contains(".accessibilityIdentifier(\"lessons.back\")"))
        #expect(screen.contains("private var title: String { hitting ? \"Paid hitting\" : \"Lessons\" }") && !screen.contains("addLink") && !screen.contains("addLabel"))
        for title in ["Current", "Past"] {
            #expect(screen.contains("Text(\"\(title)\").font(.footnote.weight(.bold)).tracking(0.5).textCase(.uppercase).foregroundStyle(SagePaint.secondaryText).padding(.leading, -9.5).accessibilityAddTraits(.isHeader)"), "\(title) is the compact uppercase section label of frames 48/110")
        }
        for banned in [".foregroundStyle(.secondary)", ".foregroundStyle(Color.", ".buttonStyle(.bordered)", "preferredColorScheme", "Color(hex:", "Color.accentColor", "Label(addLabel"] {
            #expect(!screen.contains(banned), "\(banned)")
        }
    }
}
