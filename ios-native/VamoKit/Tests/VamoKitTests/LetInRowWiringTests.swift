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
        let run = Self.section(of: todo, from: "private static let letInCommand = ", to: "\n}\n")
        let letIn = Self.section(of: run, from: "if isLetIn {", to: "} else if case .object(let fields)")
        let recordedBeforeAnyRefresh = run.contains("refresh: !isLetIn") && letIn.contains("let result = session.recordLetIn(rowKey: card.id, position: position, output: output)") && letIn.contains("session.dataChanged()")
        let announcedNotToasted = letIn.contains("if let line = result.confirmation { AccessibilityNotification.Announcement(line).post() }") && !letIn.contains("toasts") && !letIn.contains("message")
        let letInCommandOnly = todo.contains("private static let letInCommand = \"bookings.approve\"") && run.contains("let isLetIn = name == Self.letInCommand")
        let otherActionsKeepTheirGenericPath = run.contains("} else if case .object(let fields) = output, case .string(let message)? = fields[\"message\"], !message.isEmpty {\n                toasts.success(message)")
        let rereadsAfterwardsWithoutResubmitting = run.contains("await reload()") && run.components(separatedBy: "session.api.run").count - 1 == 1
        #expect(!run.isEmpty && !letIn.isEmpty)
        #expect(recordedBeforeAnyRefresh)
        #expect(announcedNotToasted)
        #expect(letInCommandOnly)
        #expect(otherActionsKeepTheirGenericPath)
        #expect(rereadsAfterwardsWithoutResubmitting)
    }

    @Test(.enabled(if: LetInRowWiringTests.appSources != nil)) func theConfirmationReplacesTheActionableRowStaysThroughTheRefreshAndHasNoAction() {
        let todo = Self.source("TodoSection.swift")
        let confirmed = Self.section(of: todo, from: "private struct LetInConfirmedRow: View {", to: "private struct TodoCardRow: View {")
        let body = Self.section(of: todo, from: "    var body: some View {\n        let rows = slots", to: "private struct LetInConfirmedRow: View {")
        let replacesTheRow = body.contains("if let line = session.letIn.confirmation(for: id) {\n                            LetInConfirmedRow(line: line)\n                        } else if let card = list.cards.first(where: { $0.id == id }) {\n                            TodoCardRow(card: card, position: index, reload: reload)")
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
        let explicitRefresh = coach.components(separatedBy: ".refreshable {\n                session.clearLetIn()").count - 1 == 1 && coach.contains(".refreshable {\n            session.clearLetIn()\n            weeks = []") && home.contains(".refreshable {\n                session.clearLetIn()\n                await reload()")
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
