import Foundation
import Testing
@testable import VamoKit

struct LetInRowWiringTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("TodoSection.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("LET IN gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: LetInRowWiringTests.appSources != nil)) func theLetInActionShowsOnlyTheServerConfirmedLineInPlaceAndNeverTheLegacyMessageOrAToast() {
        let todo = Self.source("TodoSection.swift")
        let run = Self.section(of: todo, from: "    private func run(_ action: TodoList.Action) async {", to: "\n}\n")
        let letIn = Self.section(of: run, from: "if isLetIn {", to: "} else if case .object(let fields)")
        let recordedBeforeAnyRefresh = run.contains("refresh: !isLetIn") && letIn.contains("let result = session.recordLetIn(rowKey: card.id, position: position, output: output)") && letIn.contains("session.dataChanged()")
        let announcedNotToasted = letIn.contains("if let line = result.confirmation { AccessibilityNotification.Announcement(line).post() }") && !letIn.contains("toasts") && !letIn.contains("message")
        let letInCommandOnly = run.contains("let isLetIn = action.key == \"approve\"") && todo.components(separatedBy: "let isLetIn = ").count - 1 == 1
        let otherActionsKeepTheirGenericPath = run.contains("} else if case .object(let fields) = output, case .string(let message)? = fields[\"message\"], !message.isEmpty {\n                toasts.success(message)")
        let rereadsAfterwardsWithoutResubmitting = run.contains("await reload()") && run.components(separatedBy: "session.api.run").count - 1 == 1 && run.contains("session.api.runAction(request.method, request.path, request.body, as: JSONValue.self)")
        #expect(!run.isEmpty && !letIn.isEmpty)
        #expect(recordedBeforeAnyRefresh)
        #expect(announcedNotToasted)
        #expect(letInCommandOnly)
        #expect(otherActionsKeepTheirGenericPath)
        #expect(rereadsAfterwardsWithoutResubmitting)
    }

    @Test(.enabled(if: LetInRowWiringTests.appSources != nil)) func theToDoPageInChatSendsAnAnswerOnceAndSaysOnlyWhatTheServerSays() throws {
        let page = Self.source("TodoThreadScreen.swift")
        let run = Self.section(of: page, from: "    private func run(_ action: TodoList.Action, method: String? = nil) async {", to: "\n    }\n")
        #expect(run.contains("guard !busy, case .run(let request) = TodoActionPlan.plan(action, confirmed: true) else { return }") && run.contains("busy = true\n        defer { busy = false }"), "a second tap sends nothing")
        #expect(run.components(separatedBy: "session.api.run").count - 1 == 1 && run.contains("session.api.runAction(request.method, request.path, body, as: JSONValue.self)"), "one answer, one call")
        #expect(run.components(separatedBy: "toasts.").count - 1 == 2 && run.contains("case .string(let message)? = fields[\"message\"], !message.isEmpty {\n            toasts.success(message)\n        } else if action.key == \"iPaid\", let cents = item.amount?.cents {"), "the notice is the server's sentence, only I paid has one of its own")
        let answered = try #require(run.range(of: "session.dataChanged()")).lowerBound, read = try #require(run.range(of: "await reload()", options: .backwards)).lowerBound
        #expect(answered < read && run.hasSuffix("        await reload()"), "the list is read again after the answer")
        #expect(Self.source("TodoLines.swift").contains("Text(item.outcome ?? \"\")") && !page.contains("outcome ="), "the line under Done is the server's")
    }

    @Test(.enabled(if: LetInRowWiringTests.appSources != nil)) func theConfirmationReplacesTheActionableRowStaysThroughTheRefreshAndHasNoAction() {
        let todo = Self.source("TodoSection.swift")
        let confirmed = Self.section(of: todo, from: "private struct LetInConfirmedRow: View {", to: "private struct TodoCardRow: View {")
        let body = Self.section(of: todo, from: "    var body: some View {\n        let rows = slots", to: "private struct LetInConfirmedRow: View {")
        let replacesTheRow = body.contains("if let line = session.letIn.confirmation(for: id) {\n                            LetInConfirmedRow(line: line)\n                        } else if let card = list.cards.first(where: { $0.id == id }) {\n                            TodoCardRow(card: card, position: index, reload: reload, coachLayout: coachLayout)")
        let heldAfterTheCardLeavesTheList = body.contains("case .held(let id):\n                        if let line = session.letIn.confirmation(for: id) { LetInConfirmedRow(line: line) }") && body.contains("if !rows.isEmpty {") && todo.contains("TodoHeldRows.order(cardIds: list.cards.map(\\.id), held: heldPositions)")
        let noActionOnTheConfirmation = !confirmed.contains("Button") && !confirmed.contains("NavigationLink") && !confirmed.contains("onTapGesture") && !confirmed.contains("Task {") && confirmed.contains("Text(line)")
        let noTimerOrDelay = !todo.contains("Task.sleep") && !todo.contains("Timer") && !todo.contains("asyncAfter") && !todo.contains("DispatchQueue")
        #expect(!confirmed.isEmpty && !body.isEmpty)
        #expect(replacesTheRow)
        #expect(heldAfterTheCardLeavesTheList)
        #expect(noActionOnTheConfirmation)
        #expect(noTimerOrDelay)
    }

    @Test(.enabled(if: LetInRowWiringTests.appSources != nil)) func theHeldLineClearsOnlyOnNavigationExplicitRefreshSignOutOrAccountChange() {
        let todo = Self.source("TodoSection.swift")
        let store = Self.source("SessionStore.swift")
        let coach = Self.source("CoachCalendar.swift")
        let home = Self.source("HomeScreen.swift")
        let signOut = Self.section(of: store, from: "    func signOut() {", to: "    func passwordSaved() async {")
        let enter = Self.section(of: store, from: "    private func enter(_ account: Account, generation: Int) {", to: "    func refreshAccount() async {")
        let navigation = todo.contains(".onChange(of: navigationSignature) { _, _ in session.clearLetIn() }") && todo.contains("\\(navigator.selected.rawValue)|\\(navigator.paths[navigator.selected]?.count ?? 0)|\\(navigator.sheet == nil ? 0 : 1)")
        let explicitRefresh = !coach.contains("clearLetIn") && Self.source("CalendarTodoHost.swift").contains("session.clearLetIn()\n                    await load()") && home.contains(".refreshable {\n                            session.clearLetIn()\n                            await reload()")
        let signOutClears = signOut.contains("clearLetIn()")
        let accountChangeClears = enter.contains("previous.userId != account.userId") && enter.contains("clearLetIn()")
        let storeOwnsTheState = store.contains("private(set) var letIn = LetInFeedback()") && store.contains("func recordLetIn(rowKey: String, position: Int, output: JSONValue?) -> LetInOutcome {") && store.contains("func clearLetIn() {")
        #expect(navigation)
        #expect(explicitRefresh)
        #expect(signOutClears)
        #expect(accountChangeClears)
        #expect(storeOwnsTheState)
    }
}
