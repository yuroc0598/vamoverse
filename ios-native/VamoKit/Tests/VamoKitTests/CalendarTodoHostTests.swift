import Foundation
import Testing
@testable import VamoKit

struct CalendarTodoHostTests {
    static let appSources: URL? = {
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

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("TODO HOST gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: CalendarTodoHostTests.appSources != nil)) func theDefaultOnProviderCalendarMountsTheTodoHostExactlyOnceAboveTheGridAndNotOnTheLegacyBranches() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct TodayAndTomorrow: View {")
        let flagBranch = Self.section(of: screen, from: "if CalendarGridFlag.enabled {", to: "} else if view == \"week\" {")
        let legacy = Self.section(of: screen, from: "} else if view == \"week\" {", to: ".task { setup")
        let hostAboveTheGrid = flagBranch.contains("VStack(spacing: 0) {\n                    CalendarTodoHost()\n                    CalendarDayGridScreen(")
        let onceInTheFlagBranch = Self.count(of: "CalendarTodoHost(", in: flagBranch) == 1
        let onceInTheFile = Self.count(of: "CalendarTodoHost(", in: coach) == 1
        let notOnLegacyBranches = !legacy.contains("CalendarTodoHost") && !Self.section(of: coach, from: "struct TodayAndTomorrow: View {", to: "struct CalendarWeeksList: View {").contains("CalendarTodoHost")
        let legacyBranchesUnchanged = legacy.contains("CalendarWeeksList(today: today, setup: $setup)") && legacy.contains("TodayAndTomorrow(today: today, setup: $setup)")
        let gridKeepsItsIdentity = flagBranch.contains(".id(view)")
        #expect(!screen.isEmpty && !flagBranch.isEmpty && !legacy.isEmpty)
        #expect(hostAboveTheGrid)
        #expect(onceInTheFlagBranch)
        #expect(onceInTheFile)
        #expect(notOnLegacyBranches)
        #expect(legacyBranchesUnchanged)
        #expect(gridKeepsItsIdentity)
    }

    @Test(.enabled(if: CalendarTodoHostTests.appSources != nil)) func theHostRendersTheExistingSharedTodoSectionOnceLoadsWithoutDuplicatesAndClearsAHeldLineOnlyOnAnExplicitRefresh() {
        let host = Self.source("CalendarTodoHost.swift")
        let body = Self.section(of: host, from: "    var body: some View {", to: "    private func load() async {")
        let refresh = Self.section(of: body, from: ".refreshable {", to: ".frame(height:")
        let loadBody = Self.section(of: host, from: "    private func load() async {", to: "\n}\n")
        let sharedSection = Self.count(of: "TodoSection(list: todo, reload: load)", in: host) == 1 && Self.count(of: "TodoSection(", in: host) == 1
        let hostIsTheOnlyNewSite = !Self.source("CalendarDayGrid.swift").contains("TodoSection(") && !Self.source("CalendarAvailabilitySheet.swift").contains("TodoSection(")
        let sameCommand = host.contains("try? await session.api.run(.todoList)") && Self.count(of: ".todoList", in: host) == 1
        let loadsOnAppearDataChangeAndForeground = host.contains(".task { await load() }") && host.contains(".onChange(of: session.dataVersion) { _, _ in Task { await load() } }") && host.contains(".onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }")
        let overlappingLoadsAreCoalesced = loadBody.contains("if loading {\n            again = true\n            return\n        }") && loadBody.contains("} while again")
        let clearsOnlyInsideTheExplicitRefresh = Self.count(of: "session.clearLetIn()", in: host) == 1 && refresh.contains("session.clearLetIn()\n                    await load()")
        let backgroundReloadsNeverClear = !loadBody.contains("clearLetIn") && !Self.section(of: body, from: ".task { await load() }", to: "\n    }\n").contains("clearLetIn")
        let shownOnlyWithCardsOrAHeldLine = host.contains("return !todo.cards.isEmpty || !session.letIn.lines.isEmpty")
        let accountChangeDropsTheList = host.contains(".onChange(of: session.account?.userId) { _, _ in todo = nil }")
        let boundedHeight = host.contains("private static let tallest: CGFloat = 280") && host.contains(".frame(height: contentHeight > 0 ? min(contentHeight, Self.tallest) : Self.tallest)")
        let noNewCopy = !host.contains("Text(") && !host.contains("Label(") && !host.contains("Button(")
        #expect(!body.isEmpty && !refresh.isEmpty && !loadBody.isEmpty)
        #expect(sharedSection)
        #expect(hostIsTheOnlyNewSite)
        #expect(sameCommand)
        #expect(loadsOnAppearDataChangeAndForeground)
        #expect(overlappingLoadsAreCoalesced)
        #expect(clearsOnlyInsideTheExplicitRefresh)
        #expect(backgroundReloadsNeverClear)
        #expect(shownOnlyWithCardsOrAHeldLine)
        #expect(accountChangeDropsTheList)
        #expect(boundedHeight)
        #expect(noNewCopy)
    }
}
