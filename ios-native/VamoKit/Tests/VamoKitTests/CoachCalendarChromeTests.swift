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

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func todayIsAlwaysVisibleOnEveryCalendarTab() {
        let coach = Self.source("CoachCalendar.swift")
        #expect(!coach.contains("showsToday"))
        #expect(coach.contains("EPTodayPill(action: goToday)"))
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(!views.contains("showsToday"))
        #expect(!views.contains(".accessibilityIdentifier(\"calendar.month.today\")"), "the month grid keeps no inline Today button; the header pill owns Today on every tab")
    }

    @Test func thePlusKeepsTheWhiteFaceAndTheFortyFourPointTarget() {
        #expect(CoachCalendarChrome.plusFill == EmeraldPearl.white && CoachCalendarChrome.plusGlyph == EmeraldPearl.green && CoachCalendarChrome.plusRadius == 8 && CoachCalendarChrome.target == 44)
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func theCoachHeaderIsOneLeadingHeadingWithTodayAndThePlusAndNoCentredTitleAndNoMoreMenu() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains(".navigationTitle(\"\")") && screen.contains(".accessibilityAddTraits(.isHeader)"))
        #expect(!screen.contains("showsToday") && screen.contains("CoachAddMenu(date:"))
        #expect(!screen.contains("showsToday") && screen.contains("EPTodayPill(action: goToday)"))
        #expect(screen.contains("EPTodayPill(action: goToday)"))
        #expect(!screen.contains("ellipsis") && !screen.contains("\"Courts\"") && !screen.contains("Time between lessons") && !screen.contains("Menu {"))
        let add = Self.section(of: coach, from: "struct CoachAddMenu: View {", to: "struct CoachCalendarMoreMenu: View {")
        let face = Self.section(of: add, from: "private var plusFace", to: "    var body: some View {")
        #expect(!face.isEmpty && face.contains("EPHeaderCircleFace(systemName: \"plus\")") && face.contains(".foregroundStyle(light ? EP.green : Color.accentColor)") && face.contains(".background(light ? EP.white : Color.accentColor.opacity(0.15), in: RoundedRectangle(cornerRadius: CoachCalendarChrome.plusRadius))") && !face.contains("strokeBorder") && !face.contains(".border("))
        #expect(coach.components(separatedBy: "CoachAddMenu(").count - 1 == 2 && coach.components(separatedBy: "CoachAddMenu(date: tab").count - 1 == 1 && coach.components(separatedBy: "CoachAddMenu(date: start.date, time: start.time)").count - 1 == 1 && coach.components(separatedBy: "ForEach(Array(items.enumerated()), id: \\.element.key)").count - 1 == 1 && coach.contains("SingleActionChoice.resolve(count: items.count)"))
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func todayMovesOnlyTheCurrentViewsAnchorAndNeverTheChipChoice() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        let today = Self.section(of: screen, from: "    private func goToday() {", to: "    private var selection: Binding<CalendarViewTab> {")
        #expect(today.contains("case .list:\n            todayStamp += 1") && today.contains("dayDate = today\n            anchor = today\n            todayStamp += 1") && today.contains("case .month:\n            monthAnchor = nil"))
        #expect(!today.contains("choice.reset()") && !today.contains("choice ="))
        let views = Self.source("CalendarAgendaViews.swift")
        #expect(!views.contains("showsToday") && views.contains("onDate: onDate, part: .header)") && views.contains("onDate: { tapped in monthDay.wrappedValue = tapped }, selectedDay: shownDay, part: .grid)") && views.contains("@Binding var monthDate: String?"))
        let home = Self.source("HomeScreen.swift")
        #expect(!home.contains("showsToday"))
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func theHeaderChangeLeavesTheGridMutationScopeAndChipsAlone() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains("EPSegmented(selection: selection, options: CalendarViewTab.allCases.map { (value: $0, label: $0.label) },") && screen.contains("label: \"View\", identifier: \"calendar.view\",") && screen.contains("            switch tab {") && screen.contains(".id(gridIdentity)"))
        #expect(coach.components(separatedBy: "CalendarDayGridScreen(").count - 1 == 1)
        #expect(!screen.contains("AgendaChipBar") && screen.components(separatedBy: "CoachScopeHost(").count - 1 == 1 && screen.components(separatedBy: ".environment(\\.coachScope, projection)").count - 1 == 1)
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.components(separatedBy: "@Environment(\\.coachScope)").count - 1 == 3 && !grid.contains("CoachScopeHost") && !grid.contains("AgendaChipBar") && !grid.contains("CalendarChipChoice"))
        #expect(grid.contains("candidates: coachScope.editable ? candidates(layout) : []") && grid.contains("let canChange = coachScope.editable && (") && grid.contains("let canCreate = coachScope.editable && ("))
    }

    @Test func theNavigationBarIsHiddenOnlyForTheTabRootWithTheAssistantOff() {
        #expect(CoachCalendarChrome.hidesNavigationBar(tabRoot: true, assistantEnabled: false))
        #expect(!CoachCalendarChrome.hidesNavigationBar(tabRoot: true, assistantEnabled: true), "the Assistant button lives in the shared bar")
        #expect(!CoachCalendarChrome.hidesNavigationBar(tabRoot: false, assistantEnabled: false), "a pushed or presented Calendar keeps Back and the swipe")
        #expect(!CoachCalendarChrome.hidesNavigationBar(tabRoot: false, assistantEnabled: true))
        #expect(CoachCalendarChrome.headerLine == CalendarPaletteSpec.line)
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func theAppOwnedHeaderRowHasTheFullTitleThenTodayThenTheFramedAddOnTheGreenHeroAndNeverTruncates() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        let headerStart = screen.range(of: "    private var coachHeader: some View {")
        #expect(headerStart != nil)
        let header = headerStart.map { String(screen[$0.lowerBound...]).components(separatedBy: "\n    }\n")[0] } ?? ""
        #expect(!header.isEmpty && header.components(separatedBy: "Text(headerTitle)").count - 1 == 1)
        #expect(screen.contains("private var headerTitle: String { navigator.coachNav?.tabs.first { $0.key == \"calendar\" }?.label ?? \"Calendar\" }"))
        #expect(header.contains("Text(headerTitle)\n                .font(.system(size: EmeraldPearl.Geometry.pageTitleSize, weight: .bold))\n                .frame(maxWidth: .infinity, alignment: .leading)\n                .layoutPriority(1)\n                .accessibilityAddTraits(.isHeader)\n                .accessibilityIdentifier(\"calendar.heading\")"))
        let order = ["Text(headerTitle)", "EPTodayPill(action: goToday)", "CoachAddMenu(date:"].compactMap { header.range(of: $0)?.lowerBound }
        #expect(order.count == 3 && order == order.sorted())
        #expect(!coach.contains("CoachCalendarMoreMenu().fixedSize()"), "Courts and Time between lessons moved to Settings → Coaching")
        #expect(header.contains("EPTodayPill(action: goToday)\n                .fixedSize()"))
        #expect(header.contains(".frame(minHeight: CoachCalendarChrome.target)") && !header.contains(".padding(.horizontal, 16)"), "the green region owns the 16pt padding")
        #expect(!header.contains("lineLimit") && !header.contains("minimumScaleFactor") && !header.contains("truncationMode") && !header.contains("ellipsis") && !header.contains("Menu {"), "the title wraps at larger Dynamic Type; it is never truncated or shrunk")
        #expect(!header.contains("Rectangle().fill") && !header.contains("headerLine"), "no divider under the green hero")
        let body = screen.components(separatedBy: "    var body: some View {\n        VStack(spacing: 0) {\n").last ?? ""
        #expect(body.hasPrefix("            EPGreenRegion(content: {\n                VStack(alignment: .leading, spacing: 16) {\n                    coachHeader\n                        .padding(.top, 21)\n                    EPSegmented(selection: selection,"), "the header is the first child of the hero, above the view switch")
        #expect(screen.components(separatedBy: "coachHeader").count - 1 == 2 && !screen.contains("CalendarTodoHost"))
    }

    @Test(.enabled(if: CoachCalendarChromeTests.appSources != nil)) func onlyTheCoachTitleTodayAndAddToolbarItemsMovedAndTheBarHidesOnlyThroughTheRootPolicy() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(!screen.contains("ToolbarItem") && !screen.contains(".topBarLeading") && !screen.contains(".topBarTrailing") && !screen.contains(".toolbar {"))
        #expect(screen.components(separatedBy: ".toolbar(").count - 1 == 1 && screen.contains(".toolbar(CoachCalendarChrome.hidesNavigationBar(tabRoot: tabRoot, assistantEnabled: session.assistantEnabled) ? Visibility.hidden : Visibility.automatic, for: .navigationBar)"))
        #expect(screen.contains(".navigationTitle(\"\")\n        .navigationBarTitleDisplayMode(.inline)\n        .toolbar(CoachCalendarChrome"))
        #expect(screen.contains("    let tabRoot: Bool\n") && screen.contains("    init(tabRoot: Bool = false) {\n        self.tabRoot = tabRoot\n    }"))
        let tabs = Self.source("MainTabs.swift")
        #expect(tabs.components(separatedBy: "CoachCalendarScreen(").count - 1 == 1 && tabs.contains("case .calendar: if account.isProvider { CoachCalendarScreen(tabRoot: true) } else { HomeScreen(account: account) }"))
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.components(separatedBy: "CoachCalendarScreen()").count - 1 == 2 && navigator.components(separatedBy: "CoachCalendarScreen(").count - 1 == 2 && !navigator.contains("tabRoot"))
        #expect(tabs.components(separatedBy: ".toolbar { TopBar(account: account) }").count - 1 == 2 && tabs.contains("if session.assistantEnabled {\n            ToolbarItem(placement: .topBarLeading) { AssistantButton() }\n        }"), "the shared shell and the optional Assistant are unchanged")
        #expect(!tabs.replacingOccurrences(of: ".toolbar(.hidden, for: .tabBar)", with: "").contains("toolbar(.hidden") && !tabs.contains("Visibility.hidden"))
        for (name, text) in Self.allSources() where !["MainTabs.swift", "Navigator.swift", "CoachCalendar.swift"].contains(name) { #expect(!text.contains("CoachCalendarScreen("), "\(name)") }
    }
}
