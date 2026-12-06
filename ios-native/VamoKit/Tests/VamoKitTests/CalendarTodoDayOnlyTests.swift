import Foundation
import Testing
@testable import VamoKit

struct CalendarTodoDayOnlyTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarTodoHost.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test func toDoShowsOnTheDayViewAndNoOtherViewForEveryTab() {
        let expected: [CalendarViewTab: Bool] = [.day: true, .list: false, .week: false, .month: false]
        #expect(Set(CalendarViewTab.allCases) == Set(expected.keys))
        for tab in CalendarViewTab.allCases { #expect(tab.showsTodo == expected[tab], "\(tab)") }
        #expect(CalendarViewTab.allCases.filter(\.showsTodo) == [.day])
    }

    @Test func theRuleIsIndependentOfTheChipRuleAndOfTheStoredViewDefault() {
        for tab in CalendarViewTab.allCases { #expect(tab.showsTodo == (tab == .day)) }
        #expect(CalendarViewTab.list.honorsChips && CalendarViewTab.month.honorsChips && !CalendarViewTab.day.honorsChips && !CalendarViewTab.week.honorsChips)
        #expect(CalendarViewTab(stored: "garbage") == .day && CalendarViewTab(stored: "list") == .list && CalendarViewTab(stored: "week") == .week && CalendarViewTab(stored: "month") == .month && CalendarViewTab(stored: "day") == .day)
        #expect(CalendarViewTab.allCases == [.list, .day, .week, .month])
        #expect(CalendarViewTab.list.label == "List" && CalendarViewTab.day.label == "Day" && CalendarViewTab.week.label == "Week" && CalendarViewTab.month.label == "Month")
    }

    @Test(.enabled(if: CalendarTodoDayOnlyTests.appSources != nil)) func theParentAndPlayerCalendarGatesItsSingleTodoSectionOnTheDayViewAndKeepsItsDefaultViewAndSingleRead() {
        let home = Self.source("HomeScreen.swift")
        #expect(!home.isEmpty)
        #expect(Self.count(of: "TodoSection(", in: home) == 1)
        #expect(home.contains("                if tab.showsTodo, let todo = data.todo { TodoSection(list: todo, reload: reload) }\n"))
        #expect(!home.contains("if let todo = data.todo {"))
        #expect(home.contains("@State private var tab = CalendarViewTab.list"))
        #expect(Self.count(of: "session.api.run(", in: home) == 7 && Self.count(of: ".todoList", in: home) == 1)
        #expect(!home.contains(".task") && !home.contains(".onChange(") && !home.contains(".onAppear"))
        let order = ["tab.showsTodo, let todo = data.todo", "CalendarViewSwitch(selection: $tab)", "PlayerRangeHost(tab: tab"].compactMap { home.range(of: $0)?.lowerBound }
        #expect(order.count == 3 && order == order.sorted())
    }

    @Test(.enabled(if: CalendarTodoDayOnlyTests.appSources != nil)) func theProviderCalendarKeepsTheHostMountedOnEveryViewAndOnlyTellsItWhetherToShow() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(!screen.isEmpty)
        #expect(Self.count(of: "CalendarTodoHost(", in: coach) == 1)
        #expect(screen.contains("            coachHeader\n            CalendarTodoHost(showing: tab.showsTodo)\n            CalendarViewSwitch(selection: selection)\n            switch tab {"))
        let body = Self.section(of: screen, from: "    var body: some View {\n        VStack(spacing: 0) {\n", to: "\n        .navigationTitle(")
        let hostLine = body.components(separatedBy: "\n").first { $0.contains("CalendarTodoHost(") } ?? ""
        #expect(hostLine == "            CalendarTodoHost(showing: tab.showsTodo)")
        #expect(!body.contains("if tab") && !body.contains("tab == .day {\n            CalendarTodoHost") && !body.contains("tab.showsTodo {"))
        #expect(Self.count(of: "showsTodo", in: coach) == 1)
    }

    @Test(.enabled(if: CalendarTodoDayOnlyTests.appSources != nil)) func theHostTakesOnlyAShowingFlagHidesItsContentWithoutTouchingItsLoadsGateEligibilityOrRefresh() {
        let host = Self.source("CalendarTodoHost.swift")
        #expect(!host.isEmpty)
        #expect(host.contains("struct CalendarTodoHost: View {\n    let showing: Bool\n    @Environment(SessionStore.self) private var session\n"))
        #expect(Self.count(of: "showing", in: host) == 2)
        #expect(host.contains("    private var visible: TodoList? {\n        guard showing else { return nil }\n        guard let todo = gate.value(for: scope) else { return nil }\n        return !todo.cards.isEmpty || !session.letIn.lines.isEmpty ? todo : nil\n    }"))
        let body = Self.section(of: host, from: "    var body: some View {", to: "    private func load() async {")
        #expect(body.contains("Color.clear.frame(height: 0).accessibilityHidden(true)\n                .task { await load() }"))
        #expect(body.contains(".onChange(of: session.dataVersion) { _, _ in Task { await load() } }") && body.contains(".onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }"))
        #expect(body.contains("            if let todo = visible {\n                ScrollView {"))
        #expect(!host.contains("CalendarViewTab") && !host.contains(".day") && !host.contains("tab."))
        #expect(Self.count(of: ".todoList", in: host) == 1 && Self.count(of: "session.clearLetIn()", in: host) == 1)
        #expect(host.contains("return !todo.cards.isEmpty || !session.letIn.lines.isEmpty ? todo : nil"))
    }

    @Test(.enabled(if: CalendarTodoDayOnlyTests.appSources != nil)) func theCalendarTabBadgeTheDayTitleAndTheOtherTodoSitesAreUntouched() {
        let tabs = Self.source("MainTabs.swift")
        #expect(tabs.contains("    private func badge(_ tab: AppTab) -> Int {\n        (session.account ?? account).tabs?.first { $0.key == tab.rawValue }?.badge ?? 0\n    }"))
        #expect(tabs.contains(".badge(badge(tab))"))
        #expect(!tabs.contains("showsTodo") && !Self.source("SessionStore.swift").contains("showsTodo"))
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("return CalendarDayTitle.resolve(date: date, loadedTitle: model.calendar.displayValue?.days.first { $0.date == date }?.title,") && Self.count(of: "CalendarDayTitle.resolve(", in: grid) == 1 && !grid.contains("showsTodo") && !grid.contains("TodoSection"))
        var users: [String] = []
        if let root = Self.appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) {
            for name in names.sorted() where name.hasSuffix(".swift") {
                if Self.source(name).contains("showsTodo") { users.append(name) }
            }
        }
        #expect(users == ["CoachCalendar.swift", "HomeScreen.swift"])
    }
}
