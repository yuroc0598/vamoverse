import Foundation
import Testing
@testable import VamoKit

struct GroupDetailsEditScreenTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("GroupDetailsEditScreen.swift").path) ? candidate : nil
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

    @Test(.enabled(if: GroupDetailsEditScreenTests.appSources != nil)) func theEditorShowsBoxedTimePlaceDescriptionPlanThenSaveAndNoNoteOrMapControl() {
        let screen = Self.source("GroupDetailsEditScreen.swift")
        #expect(screen.contains("struct GroupDetailsEditScreen: View {") && screen.contains(".navigationTitle(GroupDetailsEditCopy.title)"))
        let order = ["edit.time", "edit.place", "edit.description", "edit.plan", "edit.save"].compactMap { screen.range(of: "\"\($0)\"")?.lowerBound }
        #expect(order.count == 5 && order == order.sorted())
        for token in ["placeNote", "\"note\"", ".note", "Note", "Map", "Link(", "openURL", "DatePicker", "Picker(", "Toggle(", "navigationBarBackButtonHidden", "interactiveDismissDisabled", "alert(", "confirmationDialog"] {
            #expect(!screen.contains(token), "\(token)")
        }
        #expect(screen.contains("TextField(GroupDetailsEditCopy.time, text: $draft.time, prompt: Text(GroupDetailsEditCopy.time).foregroundStyle(SagePaint.secondaryText))") && screen.contains("TextField(GroupDetailsEditCopy.place, text: $draft.place, prompt: Text(GroupDetailsEditCopy.place).foregroundStyle(SagePaint.secondaryText))"))
        #expect(screen.contains("text: $draft.description") && screen.contains("text: $draft.plan"))
        #expect(Self.count(of: "fieldBox(GroupDetailsEditCopy.", in: screen) == 4 && screen.contains("EPFieldBox"), "the four fields are boxed with labels above, not boxless form rows")
        #expect(!screen.contains("Form"), "no grouped-form chrome around the editor")
    }

    @Test(.enabled(if: GroupDetailsEditScreenTests.appSources != nil)) func theDraftIsOnlyEditedByTheUserAndNeverReplacedByAResultOrADismiss() {
        let screen = Self.source("GroupDetailsEditScreen.swift")
        #expect(Self.count(of: "draft = ", in: screen.replacingOccurrences(of: "_draft = ", with: "")) == 0 && Self.count(of: "_draft = State(initialValue: GroupDetailsEditDraft(details: details))", in: screen) == 1)
        let rejected = Self.section(of: screen, from: "        case .rejected(let error):", to: "        case .unconfirmed")
        #expect(!rejected.isEmpty && rejected.contains("session.handle(error)") && rejected.contains("toasts.error(error)"))
        #expect(!rejected.contains("dismiss()") && !rejected.contains("toasts.success") && !rejected.contains("adopt("))
        let unconfirmed = Self.section(of: screen, from: "        case .unconfirmed(let reconciled):", to: "    private func retryRead() async {")
        #expect(unconfirmed.contains("if let reconciled { adopt(reconciled) }") && unconfirmed.contains("notice = .unconfirmed") && !unconfirmed.contains("dismiss()") && !unconfirmed.contains("toasts.success"))
        #expect(Self.count(of: "dismiss()", in: screen) == 2)
    }

    @Test(.enabled(if: GroupDetailsEditScreenTests.appSources != nil)) func saveSendsTheOneCommandThroughTheFlowAndTheReadIsTheOnlyThingThatReplacesDetails() {
        let screen = Self.source("GroupDetailsEditScreen.swift")
        #expect(Self.count(of: ".messagesUpdateGroupDetails", in: screen) == 1 && Self.count(of: "GroupDetailsEdit.run(", in: screen) == 1)
        #expect(screen.contains("save: { try await api.runBound(.messagesUpdateGroupDetails, input, stillCurrent: stillCurrent) }"))
        #expect(screen.contains("read: { try await api.runBound(.messagesGroupDetails, ThreadIdInput(threadId: id), stillCurrent: stillCurrent) }"))
        #expect(screen.contains("threadId: id,") && Self.count(of: "runBound(", in: screen) == 3 && !screen.contains("session.api.run") && !screen.contains("api.run("))
        let retry = Self.section(of: screen, from: "    private func retryRead() async {", to: "\n}\n")
        #expect(!retry.isEmpty && !retry.contains("messagesUpdateGroupDetails") && !retry.contains("GroupDetailsEdit.run(") && retry.contains(".messagesGroupDetails"))
        #expect(retry.contains("guard let fresh = GroupDetailsEdit.verified(read, threadId: id) else { return }"))
        #expect(screen.contains("case .saved(let fresh, let changed):") && screen.contains("adopt(fresh)") && !screen.contains("adopt(draft") && !screen.contains("adopt(input"))
        #expect(screen.contains("if changed { session.dataChanged() }") && Self.count(of: "session.dataChanged()", in: screen) == 2)
    }

    @Test(.enabled(if: GroupDetailsEditScreenTests.appSources != nil)) func theSavedButReadFailedAndUnconfirmedStatesUseTheApprovedWordingAndOnlyOfferAReadRetry() {
        let screen = Self.source("GroupDetailsEditScreen.swift")
        #expect(GroupDetailsEditCopy.savedRefreshFailed == "Saved, but couldn’t refresh details." && GroupDetailsEditCopy.saveUnconfirmed == "Couldn’t confirm the save.")
        #expect(screen.contains("GroupDetailsEditCopy.savedRefreshFailed") && screen.contains("GroupDetailsEditCopy.saveUnconfirmed"))
        #expect(screen.contains("case .savedButRefreshFailed(let changed):") && screen.contains("notice = .refreshFailed"))
        #expect(screen.contains(".disabled(busy || notice == .refreshFailed || !live)") && screen.contains(".accessibilityIdentifier(\"edit.retryRead\")"))
        #expect(Self.count(of: "Button(", in: screen) == 2)
    }

    @Test(.enabled(if: GroupDetailsEditScreenTests.appSources != nil)) func everyAsyncResultIsAppliedOnlyForTheSameViewerThreadAndSignInAsTheOneThatAskedForIt() {
        let screen = Self.source("GroupDetailsEditScreen.swift")
        #expect(screen.contains("let opened: GroupContext") && Self.count(of: "let started = opened", in: screen) == 2 && !screen.contains("let started = context()"))
        #expect(Self.count(of: "let stillCurrent: @Sendable () async -> Bool = { await MainActor.run { started.accepts(current()) } }", in: screen) == 2)
        #expect(Self.count(of: "guard started.accepts(context()) else { return }", in: screen) == 3)
        let save = Self.section(of: screen, from: "    private func save() async {", to: "    private func retryRead() async {")
        #expect(save.range(of: "guard started.accepts(context()) else { return }")!.lowerBound > save.range(of: "await GroupDetailsEdit.run(")!.lowerBound)
        #expect(save.range(of: "guard started.accepts(context()) else { return }")!.lowerBound < save.range(of: "switch outcome {")!.lowerBound)
        #expect(screen.contains("guard !busy, opened.accepts(context()) else { return }") && Self.count(of: "guard !busy, opened.accepts(context()) else { return }", in: screen) == 2)
        #expect(screen.contains("private var live: Bool { opened.accepts(context()) }"))
        #expect(screen.contains("case .notSent:\n            break"))
        #expect(!screen.contains("Task.sleep") && !screen.contains("while "))
    }

    @Test(.enabled(if: GroupDetailsEditScreenTests.appSources != nil)) func theBlankTimeOrPlaceIsRefusedBeforeAnyRequestAndTheSaveButtonKeepsAFortyFourPointTarget() {
        let screen = Self.source("GroupDetailsEditScreen.swift")
        let save = Self.section(of: screen, from: "    private func save() async {", to: "        busy = true")
        #expect(save.contains("guard let input = draft.input(threadId: threadId) else {") && save.contains("attempted = true") && save.contains("toasts.alert = GroupDetailsEditCopy.needTimeAndPlace"))
        #expect(!save.contains("api.run") && !save.contains("session.api"))
        #expect(screen.contains(".frame(minHeight: 44)"))
        #expect(Self.count(of: "problemLine(", in: screen) == 5)
        #expect(screen.contains("fieldBox(GroupDetailsEditCopy.description, minHeight: 66)"), "the 100 Description box is 66")
        #expect(screen.contains("fieldBox(GroupDetailsEditCopy.plan, minHeight: 66)"), "the 100 Plan box is 66")
        #expect(screen.contains("field().frame(minHeight: minHeight, alignment: .topLeading)"), "the min height sits on the box content before the chrome")
        #expect(screen.contains("Text(label).font(.footnote).epText(.primary)"), "the 100 labels are regular ink")
    }
}
