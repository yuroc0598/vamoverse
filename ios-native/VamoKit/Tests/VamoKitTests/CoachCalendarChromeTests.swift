import Foundation
import Testing
@testable import VamoKit

struct CoachCalendarChromeTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CoachCalendar.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private func shows(_ tab: CalendarViewTab, _ current: String, _ month: String? = nil) -> Bool {
        CoachCalendarChrome.showsToday(tab: tab, current: current, monthAnchor: month, today: "2026-12-04")
    }

    @Test func todayIsNeverOnListAndOnlyAwayFromTheDayWeekAndMonthDefaults() {
        #expect(!shows(.list, "2026-12-20") && !shows(.list, "2026-12-04"))
        #expect(!shows(.day, "2026-12-04") && shows(.day, "2026-12-05") && shows(.day, "2026-12-03"))
        #expect(!shows(.week, "2026-12-04") && !shows(.week, "2026-11-29") && !shows(.week, "2026-12-05") && shows(.week, "2026-12-06") && shows(.week, "2026-11-28"))
        #expect(!shows(.month, "2026-12-04", nil) && !shows(.month, "2026-12-04", "2026-12-25") && shows(.month, "2026-12-04", "2027-01-01") && shows(.month, "2026-12-04", "2026-11-30"))
    }

    @Test func thePlusKeepsTheFrozenCreamFaceAndTheFortyFourPointTarget() {
        #expect(CoachCalendarChrome.plusFill == 0xFFF2E9 && CoachCalendarChrome.plusGlyph == 0x9A3412 && CoachCalendarChrome.plusRadius == 8 && CoachCalendarChrome.target == 44)
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func theCoachHeaderIsOneLeadingHeadingWithTodayAndThePlusAndNoCentredTitleAndNoMoreMenu() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains(".navigationTitle(\"\")") && screen.contains("ToolbarItem(placement: .topBarLeading) {") && screen.contains(".accessibilityAddTraits(.isHeader)"))
        #expect(screen.contains("ToolbarItemGroup(placement: .topBarTrailing) {\n                if showsToday {") && screen.contains("CoachAddMenu(framed: true)"))
        #expect(screen.contains("private var showsToday: Bool { CoachCalendarChrome.showsToday(tab: tab, current: current, monthAnchor: monthAnchor, today: today) }"))
        #expect(screen.contains("frame(minWidth: CoachCalendarChrome.target, minHeight: CoachCalendarChrome.target)"))
        #expect(!screen.contains("ellipsis") && !screen.contains("\"Courts\"") && !screen.contains("Time between lessons") && !screen.contains("Menu {"))
        let add = Self.section(of: coach, from: "struct CoachAddMenu: View {", to: "struct CoachCalendarScreen: View {")
        #expect(add.contains("Color(hex: CoachCalendarChrome.plusFill)") && add.contains("Color(hex: CoachCalendarChrome.plusGlyph)") && add.contains("RoundedRectangle(cornerRadius: CoachCalendarChrome.plusRadius)") && !add.contains("strokeBorder") && !add.contains(".border("))
        #expect(coach.components(separatedBy: "CoachAddMenu(").count - 1 == 2 && coach.components(separatedBy: "CoachAddMenu(framed: true)").count - 1 == 1 && coach.components(separatedBy: "CoachAddMenu(date: start.date, time: start.time)").count - 1 == 1 && coach.components(separatedBy: "ForEach(add, id: \\.key)").count - 1 == 1)
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func todayMovesOnlyTheCurrentViewsAnchorAndNeverTheChipChoice() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        let today = Self.section(of: screen, from: "    private func goToday() {", to: "    private var selection: Binding<CalendarViewTab> {")
        #expect(today.contains("case .list: break") && today.contains("dayDate = today\n            anchor = today\n            todayStamp += 1") && today.contains("case .month: monthAnchor = nil"))
        #expect(!today.contains("choice.reset()") && !today.contains("choice ="))
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(views.contains("onDate: onDate, showsToday: false)") && views.contains("var showsToday = true") && views.contains("@Binding var monthDate: String?"))
        let home = Self.source("HomeScreen.swift")
        #expect(!home.contains("showsToday"))
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func theHeaderChangeLeavesTheGridMutationScopeAndChipsAlone() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains("CalendarTodoHost()\n            CalendarViewSwitch(selection: selection)\n            switch tab {") && screen.contains(".id(gridIdentity)"))
        #expect(coach.components(separatedBy: "CalendarDayGridScreen(").count - 1 == 1)
        #expect(!screen.contains("AgendaChipBar") && screen.components(separatedBy: "CoachScopeHost(").count - 1 == 1 && screen.components(separatedBy: ".environment(\\.coachScope, projection)").count - 1 == 1)
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.components(separatedBy: "@Environment(\\.coachScope)").count - 1 == 3 && !grid.contains("CoachScopeHost") && !grid.contains("AgendaChipBar") && !grid.contains("CalendarChipChoice"))
        #expect(grid.contains("candidates: coachScope.editable ? candidates(layout) : []") && grid.contains("let canChange = coachScope.editable && (") && grid.contains("let canCreate = coachScope.editable && ("))
    }
}
