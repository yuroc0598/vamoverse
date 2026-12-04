import Foundation
import Testing
@testable import VamoKit

struct TodoHostRegressionTests {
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

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    private static let confirmedRule = "session.account != nil && session.confirmedGeneration == session.signInGeneration"

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("TODO HOST REGRESSION gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: TodoHostRegressionTests.appSources != nil)) func theTodoSectionIsRenderedOncePerPathAndNeverDuplicatedAcrossTheDefaultOnAndLegacyBranches() {
        var totals: [String: Int] = [:]
        for (name, text) in Self.allSources() {
            let used = Self.count(of: "TodoSection(", in: text)
            if used > 0 { totals[name] = used }
        }
        #expect(totals == ["CalendarTodoHost.swift": 1, "CoachCalendar.swift": 2, "HomeScreen.swift": 1])
        var hosts: [String: Int] = [:]
        for (name, text) in Self.allSources() where name != "CalendarTodoHost.swift" {
            let used = Self.count(of: "CalendarTodoHost", in: text)
            if used > 0 { hosts[name] = used }
        }
        #expect(hosts == ["CoachCalendar.swift": 1])
        let coach = Self.source("CoachCalendar.swift")
        let flagOn = Self.section(of: coach, from: "if CalendarGridFlag.enabled {", to: "} else if view == \"week\" {")
        let today = Self.section(of: coach, from: "struct TodayAndTomorrow: View {", to: "struct CalendarWeeksList: View {")
        let weeks = Self.section(of: coach, from: "struct CalendarWeeksList: View {", to: "struct WeekCard: View {")
        #expect(Self.count(of: "TodoSection(", in: flagOn) == 0 && Self.count(of: "CalendarTodoHost()", in: flagOn) == 1)
        #expect(Self.count(of: "TodoSection(", in: today) == 1 && Self.count(of: "TodoSection(", in: weeks) == 1)
        #expect(!today.contains("CalendarTodoHost") && !weeks.contains("CalendarTodoHost"))
        let grid = Self.source("CalendarDayGrid.swift")
        let fallbacks = Self.section(of: grid, from: "    private var fallbackList: some View {", to: "    private func selectionMenuActions()")
        #expect(!fallbacks.isEmpty && !fallbacks.contains("TodoSection") && !fallbacks.contains("CalendarTodoHost") && !grid.contains("TodoSection"))
        #expect(fallbacks.contains("ForEach(model.calendar.displayValue?.days.first { $0.date == date }?.items ?? []) { item in CalendarItemRow(item: item) }") && fallbacks.contains("Section(day.title) {"))
        #expect(!Self.source("CalendarAvailabilitySheet.swift").contains("TodoSection"))
    }

    @Test(.enabled(if: TodoHostRegressionTests.appSources != nil)) func everyHostTriggerLoadsThroughTheSameGatedReadAndTheListIsOnlyEverTheGateValue() {
        let host = Self.source("CalendarTodoHost.swift")
        let load = Self.section(of: host, from: "    private func load() async {", to: "\n}\n")
        #expect(load.contains("    private func load() async {\n        while let ticket = gate.begin(current: scope) {\n            let fetched = try? await session.api.run(.todoList)\n            if !gate.finish(ticket, result: fetched, current: scope) { break }\n        }\n    }"))
        #expect(Self.count(of: "session.api.run(.todoList)", in: host) == 1 && Self.count(of: ".todoList", in: host) == 1)
        #expect(host.contains(".task { await load() }"))
        #expect(host.contains(".onChange(of: session.dataVersion) { _, _ in Task { await load() } }"))
        #expect(host.contains(".onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }"))
        #expect(host.contains(".onChange(of: scope) { _, current in\n                    gate.scopeChanged(current: current)\n                    Task { await load() }\n                }"))
        #expect(host.contains("TodoSection(list: todo, reload: load)") && Self.count(of: "reload: load", in: host) == 1)
        #expect(Self.count(of: "gate.value", in: host) == 1 && Self.count(of: "gate.value(for: scope)", in: host) == 1, "the host may read the list only through the owner-scoped read")
        #expect(host.contains("guard let todo = gate.value(for: scope) else { return nil }") && host.contains("if let todo = visible {"))
        #expect(Self.count(of: "todo =", in: host) == Self.count(of: "let todo =", in: host), "the list must never be assigned outside the gate")
        #expect(!host.contains("gate.value =") && Self.count(of: "gate = ", in: host) == 1)
        #expect(host.contains("@State private var gate = TodoReadGate<TodoList>()"))
        #expect(!load.contains("clearLetIn") && !load.contains("scope ="))
    }

    @Test(.enabled(if: TodoHostRegressionTests.appSources != nil)) func theHostScopeFollowsTheGridsConfirmedViewerRuleAndAHeldConfirmationIsClearedOnlyByAnExplicitRefresh() {
        let host = Self.source("CalendarTodoHost.swift")
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(Self.count(of: Self.confirmedRule, in: host) == 1 && Self.count(of: Self.confirmedRule, in: grid) == 1)
        #expect(host.contains("return TodoReadScope(userId: confirmed ? session.account?.userId : nil, generation: session.signInGeneration)"))
        #expect(host.contains("return !todo.cards.isEmpty || !session.letIn.lines.isEmpty ? todo : nil"))
        let refresh = Self.section(of: host, from: ".refreshable {", to: ".frame(height:")
        #expect(Self.count(of: "session.clearLetIn()", in: host) == 1 && refresh.contains("session.clearLetIn()\n                    await load()"))
        let section = Self.source("TodoSection.swift")
        #expect(Self.count(of: "session.clearLetIn()", in: section) == 1 && section.contains(".onChange(of: navigationSignature) { _, _ in session.clearLetIn() }"))
        #expect(section.contains("session.letIn.confirmation(for: id)") && section.contains("TodoHeldRows.order(cardIds: list.cards.map(\\.id), held: heldPositions)"))
        #expect(host.contains("private static let tallest: CGFloat = 280") && !host.contains("Text(") && !host.contains("Button("))
    }

    @Test(.enabled(if: TodoHostRegressionTests.appSources != nil)) func theInitialLoadAndEveryReloadTriggerAreChainedOntoAViewThatIsRenderedBeforeAnyRowsExist() {
        let host = Self.source("CalendarTodoHost.swift")
        let body = Self.section(of: host, from: "    var body: some View {", to: "    private func load() async {")
        let triggers = [".task {", ".onChange(of: session.dataVersion)", ".onChange(of: scenePhase)", ".onChange(of: scope)"]
        let positions = triggers.map { body.range(of: $0)?.lowerBound }
        #expect(!body.isEmpty && positions.allSatisfy { $0 != nil }, "the host must load on appear and reload on data change, foreground and scope change")
        guard let conditional = body.range(of: "if let todo = visible"), let first = positions.compactMap({ $0 }).min() else {
            Issue.record("the host body must contain its conditional rows and its triggers")
            return
        }
        let before = String(body[..<first]).trimmingCharacters(in: .whitespacesAndNewlines)
        #expect(!before.hasSuffix("}"), "a trigger chained after a closing brace is attached to a Group or if whose content is empty until the first fetch lands, so it never fires")
        #expect(String(before.suffix(200)).contains("Color.clear"), "the triggers must hang on an always-present anchor view")
        for (trigger, position) in zip(triggers, positions) {
            if let position { #expect(position < conditional.lowerBound, "\(trigger) must precede the conditional rows, not follow them") }
        }
        #expect(!body.contains("Group {\n            if let todo = visible"), "no Group whose only content is the conditional rows may carry the triggers")
    }

    private final class Script {
        var calls = 0
        var results: [String?]
        init(_ results: [String?]) { self.results = results }
        func next() -> String? {
            defer { calls += 1 }
            return calls < results.count ? results[calls] : nil
        }
    }

    private struct Host {
        var gate = TodoReadGate<String>()
        var scope: TodoReadScope
        var fetched: [TodoReadScope] = []
        var concurrent: [TodoReadTicket?] = []

        mutating func load(script: Script, inFlight: (inout Host, Int) -> Void = { _, _ in }) {
            var round = 0
            while let ticket = gate.begin(current: scope) {
                fetched.append(ticket.scope)
                let result = script.next()
                inFlight(&self, round)
                round += 1
                if !gate.finish(ticket, result: result, current: scope) { break }
            }
        }

        mutating func switchTo(_ next: TodoReadScope) {
            scope = next
            gate.scopeChanged(current: next)
            concurrent.append(gate.begin(current: scope))
        }
    }

    private let maya1 = TodoReadScope(userId: "usr_maya", generation: 1)
    private let maya2 = TodoReadScope(userId: "usr_maya", generation: 2)
    private let dave3 = TodoReadScope(userId: "usr_dave", generation: 3)
    private let out4 = TodoReadScope(userId: nil, generation: 4)

    @Test func anAccountSwitchWhileAReadIsInFlightDiscardsTheOldListAndTheSameLoopLoadsTheNewAccount() {
        var host = Host(scope: maya1)
        let script = Script(["maya private list", "dave list"])
        var sawNoRowsAtOnce = false
        host.load(script: script) { host, round in
            if round == 0 {
                host.switchTo(dave3)
                sawNoRowsAtOnce = host.gate.value == nil
            }
        }
        #expect(sawNoRowsAtOnce)
        #expect(host.fetched == [maya1, dave3])
        #expect(host.gate.value(for: dave3) == "dave list")
        #expect(host.gate.value(for: maya1) == nil && host.gate.value(for: maya2) == nil && host.gate.value(for: out4) == nil)
        #expect(host.concurrent.count == 1 && host.concurrent[0] == nil)
    }

    @Test func aSignOutWhileAReadIsInFlightDiscardsItAndStartsNoFurtherRead() {
        var host = Host(scope: maya1)
        let script = Script(["maya private list", "must never be fetched"])
        host.load(script: script) { host, round in if round == 0 { host.switchTo(out4) } }
        #expect(host.fetched == [maya1])
        #expect(host.gate.value == nil && host.gate.value(for: out4) == nil && host.gate.value(for: maya1) == nil)
        #expect(script.calls == 1)
        var later = host
        later.load(script: Script(["never"]))
        #expect(later.fetched == [maya1] && later.gate.value == nil)
    }

    @Test func aDetourAndReturnToTheSameAccountWhileInFlightNeverShowsTheFirstReadsList() {
        var host = Host(scope: maya1)
        let script = Script(["first maya list", "second maya list"])
        host.load(script: script) { host, round in
            if round == 0 {
                host.switchTo(dave3)
                host.switchTo(maya1)
            }
        }
        #expect(host.fetched == [maya1, maya1])
        #expect(host.gate.value == "second maya list")
    }

    @Test func aReauthenticationOfTheSameAccountWhileInFlightDiscardsTheOlderSessionsList() {
        var host = Host(scope: maya1)
        let script = Script(["old session list", "new session list"])
        host.load(script: script) { host, round in if round == 0 { host.switchTo(maya2) } }
        #expect(host.fetched == [maya1, maya2])
        #expect(host.gate.value == "new session list")
    }

    @Test func overlappingTriggersInTheSameScopeCoalesceIntoExactlyOneFollowUpAndTheNewestListWins() {
        var host = Host(scope: maya1)
        let script = Script(["one", "two", "never"])
        host.load(script: script) { host, round in
            if round == 0 {
                host.concurrent.append(host.gate.begin(current: host.scope))
                host.concurrent.append(host.gate.begin(current: host.scope))
            }
        }
        #expect(host.fetched == [maya1, maya1])
        #expect(script.calls == 2)
        #expect(host.gate.value == "two")
        #expect(host.concurrent.count == 2 && host.concurrent.allSatisfy { $0 == nil })
    }

    @Test func aFailedReadKeepsTheCurrentAccountsListAndAFailureAfterASwitchNeverKeepsTheOldOne() {
        var host = Host(scope: maya1)
        host.load(script: Script(["maya list"]))
        #expect(host.gate.value == "maya list")
        host.load(script: Script([nil]))
        #expect(host.gate.value == "maya list" && host.fetched == [maya1, maya1])
        var switched = host
        switched.load(script: Script([nil])) { host, round in if round == 0 { host.switchTo(dave3) } }
        #expect(switched.gate.value == nil)
        #expect(switched.fetched.last == dave3)
    }

    @Test func anUnconfirmedOrSignedOutViewerStartsNoReadAtAll() {
        var host = Host(scope: out4)
        let script = Script(["must never be fetched"])
        host.load(script: script)
        #expect(host.fetched.isEmpty && script.calls == 0 && host.gate.value == nil)
    }
}
