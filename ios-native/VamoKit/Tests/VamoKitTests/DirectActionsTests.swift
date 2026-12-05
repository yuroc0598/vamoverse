import Foundation
import Testing
@testable import VamoKit

struct DirectActionsTests {
    private func thread(kind: String = "direct", coach: Bool? = nil, canBlock: Bool? = nil, iBlocked: Bool? = nil, title: String = "Alex Rivera") -> Conversation.Thread {
        Conversation.Thread(id: "cnv_1", title: title, kind: kind, muted: false, coach: coach, canBlock: canBlock, iBlocked: iBlocked)
    }

    private let context = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1)

    @Test func blockOrUnblockThenReportForBothOneToOneKindsAndBothRoles() {
        for kind in ["direct", "pair"] {
            for coach in [true, false] {
                #expect(DirectChat.actions(thread(kind: kind, coach: coach, canBlock: true, iBlocked: false)) == [.block, .report])
                #expect(DirectChat.actions(thread(kind: kind, coach: coach, canBlock: true, iBlocked: true)) == [.unblock, .report])
            }
        }
    }

    @Test func blockAndUnblockNeedTheServersCapabilityAndStateAndReportIsIndependentOfBoth() {
        for kind in ["direct", "pair"] {
            #expect(DirectChat.actions(thread(kind: kind, canBlock: false, iBlocked: false)) == [.report])
            #expect(DirectChat.actions(thread(kind: kind, canBlock: false, iBlocked: true)) == [.report])
            #expect(DirectChat.actions(thread(kind: kind, canBlock: nil, iBlocked: nil)) == [.report])
            #expect(DirectChat.actions(thread(kind: kind, canBlock: true, iBlocked: nil)) == [.report])
            #expect(DirectChat.actions(thread(kind: kind, canBlock: nil, iBlocked: false)) == [.report])
        }
    }

    @Test func aPeerWhoBlockedTheViewerLeavesOnlyReportForANonCoachAndNothingIsInferredFromCantSend() {
        let theirBlock = Conversation.Thread(id: "cnv_1", title: "Alex Rivera", kind: "direct", cantSend: "Alex Rivera isn’t taking messages from you.", canBlock: false, iBlocked: false)
        #expect(DirectChat.actions(theirBlock) == [.report])
        let viewerBlockNoFlag = Conversation.Thread(id: "cnv_1", title: "Alex Rivera", kind: "direct", cantSend: "You blocked Alex Rivera.")
        #expect(DirectChat.actions(viewerBlockNoFlag) == [.report])
    }

    @Test func groupAndUnknownKindsNeverGetTheseActionsAndOneToOneStaysOutOfRequests() {
        for kind in ["offering", "event", "group", "mystery", ""] {
            #expect(DirectChat.actions(thread(kind: kind, canBlock: true, iBlocked: false)).isEmpty)
            #expect(DirectChat.menu(thread(kind: kind, canBlock: true, iBlocked: false), muted: false).isEmpty)
        }
    }

    @Test func copyIsTheWebCopyAndOnlyBlockAndReportAskFirst() {
        #expect(DirectActionCopy.label(.block) == "Block" && DirectActionCopy.label(.unblock) == "Unblock" && DirectActionCopy.label(.report) == "Report")
        #expect(DirectActionCopy.confirm(.block, name: "Alex Rivera") == "Block Alex Rivera? They can’t message you, book with you or join your client list.")
        #expect(DirectActionCopy.confirm(.report, name: "Alex Rivera") == "Report Alex Rivera? We’ll look at it, and they won’t be able to reach you.")
        #expect(DirectActionCopy.confirm(.unblock, name: "Alex Rivera") == nil)
        #expect(DirectAction.block.needsConfirmation && DirectAction.report.needsConfirmation && !DirectAction.unblock.needsConfirmation)
        #expect(DirectActionCopy.done(.block) == "Blocked." && DirectActionCopy.done(.unblock) == "Unblocked." && DirectActionCopy.done(.report) == "Reported. They can’t reach you now.")
        #expect(DirectActionCopy.cancel == "Cancel")
    }

    @Test func theThreadWireDecodesTheServersCapabilityAndStateAndIgnoresAnythingElse() throws {
        func decode(_ extra: String) throws -> Conversation.Thread {
            try VamoJSON.decoder().decode(Conversation.self, from: Data(#"{"thread":{"id":"c","title":"T","kind":"direct"\#(extra)},"messages":[]}"#.utf8)).thread
        }
        let both = try decode(#","canBlock":true,"iBlocked":false"#)
        #expect(both.canBlock == true && both.iBlocked == false)
        let blocked = try decode(#","canBlock":true,"iBlocked":true,"blocked":true"#)
        #expect(blocked.canBlock == true && blocked.iBlocked == true)
        let absent = try decode("")
        #expect(absent.canBlock == nil && absent.iBlocked == nil)
        let wrong = try decode(#","canBlock":"yes","iBlocked":5"#)
        #expect(wrong.canBlock == nil && wrong.iBlocked == nil)
    }

    @Test func theCommandsAreTheThreadScopedOnesAndSendOnlyTheThreadId() throws {
        #expect(Command<ThreadActionInput, ThreadBlockResult>.messagesBlock.name == "messages.block")
        #expect(Command<ThreadActionInput, ThreadBlockResult>.messagesUnblock.name == "messages.unblock")
        #expect(Command<ThreadActionInput, ThreadReportResult>.messagesReport.name == "messages.report")
        let body = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(ThreadActionInput(threadId: "cnv_1"))) as? [String: String]
        #expect(body == ["threadId": "cnv_1"])
        let report = try VamoJSON.decoder().decode(ThreadReportResult.self, from: Data(#"{"reported":true,"blocked":true}"#.utf8))
        #expect(report.reported && report.blocked == true)
        #expect(try VamoJSON.decoder().decode(ThreadBlockResult.self, from: Data(#"{"blocked":false}"#.utf8)).blocked == false)
    }

    @Test func cancelAtTheConfirmationIssuesNoCommand() {
        var machine = DirectActionMachine()
        let avail: [DirectAction] = [.block, .report]
        #expect(machine.tap(.block, available: avail, context: context) == .confirm(.block))
        #expect(machine.confirming == .block && machine.busy && machine.activeID == nil)
        #expect(machine.confirm(false, available: avail, current: context) == .none)
        #expect(machine.phase == .idle && machine.initiating == nil && !machine.busy)
    }

    @Test func confirmStartsExactlyOneCallAndASecondTapOrConfirmWhileBusyDoesNothing() {
        var machine = DirectActionMachine()
        let avail: [DirectAction] = [.block, .report]
        _ = machine.tap(.block, available: avail, context: context)
        #expect(machine.tap(.report, available: avail, context: context) == .none)
        #expect(machine.tap(.block, available: avail, context: context) == .none)
        #expect(machine.confirm(true, available: avail, current: context) == .run(id: 1))
        #expect(machine.activeID == 1)
        #expect(machine.confirm(true, available: avail, current: context) == .none)
        #expect(machine.tap(.report, available: avail, context: context) == .none)
        let dispatch = machine.begin(id: 1, available: avail, current: context, cancelled: false)
        #expect(dispatch == DirectActionMachine.Dispatch(id: 1, action: .block, context: context))
        #expect(machine.begin(id: 1, available: avail, current: context, cancelled: false) == nil)
        #expect(machine.tap(.report, available: avail, context: context) == .none)
        #expect(machine.succeeded(id: 1) && machine.phase == .reconciling(id: 1))
        #expect(!machine.succeeded(id: 1))
        machine.refreshed(id: 1)
        #expect(machine.phase == .idle)
        #expect(machine.tap(.report, available: avail, context: context) == .confirm(.report))
    }

    @Test func unblockHasNoConfirmationAndRunsDirectly() {
        var machine = DirectActionMachine()
        #expect(machine.tap(.unblock, available: [.unblock, .report], context: context) == .run(id: 1))
        #expect(machine.confirming == nil && machine.activeID == 1)
    }

    @Test func anActionTheCurrentStateDoesNotOfferIsRefusedAtTapConfirmAndBegin() {
        var machine = DirectActionMachine()
        #expect(machine.tap(.block, available: [.unblock, .report], context: context) == .none && machine.phase == .idle)
        #expect(machine.tap(.unblock, available: [.report], context: context) == .none)
        _ = machine.tap(.block, available: [.block, .report], context: context)
        #expect(machine.confirm(true, available: [.unblock, .report], current: context) == .none && machine.phase == .idle)
        _ = machine.tap(.unblock, available: [.unblock, .report], context: context)
        #expect(machine.begin(id: 1, available: [.block, .report], current: context, cancelled: false) == nil && machine.phase == .idle)
    }

    @Test func aChangedViewerThreadOrSignInGenerationDropsTheActionWithoutACall() {
        let avail: [DirectAction] = [.block, .report]
        for other in [
            GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 1),
            GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 1),
            GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2),
            GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 1),
        ] {
            var atConfirm = DirectActionMachine()
            _ = atConfirm.tap(.block, available: avail, context: context)
            #expect(atConfirm.confirm(true, available: avail, current: other) == .none && atConfirm.phase == .idle)
            var atBegin = DirectActionMachine()
            _ = atBegin.tap(.block, available: avail, context: context)
            _ = atBegin.confirm(true, available: avail, current: context)
            #expect(atBegin.begin(id: 1, available: avail, current: other, cancelled: false) == nil && atBegin.phase == .idle)
            var cancelled = DirectActionMachine()
            _ = cancelled.tap(.block, available: avail, context: context)
            _ = cancelled.confirm(true, available: avail, current: context)
            #expect(cancelled.begin(id: 1, available: avail, current: context, cancelled: true) == nil && cancelled.phase == .idle)
        }
    }

    @Test func anUnconfirmedSessionCannotStartAnything() {
        var machine = DirectActionMachine()
        let unconfirmed = GroupContext.live(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2, confirmedGeneration: 1)
        #expect(unconfirmed.userId == nil)
        #expect(machine.tap(.report, available: [.report], context: unconfirmed) == .none && machine.phase == .idle)
    }

    @Test func aFailureOrACancelledResultLeavesNoPendingStateAndNeverReplays() {
        let avail: [DirectAction] = [.block, .report]
        var failed = DirectActionMachine()
        _ = failed.tap(.report, available: avail, context: context)
        _ = failed.confirm(true, available: avail, current: context)
        _ = failed.begin(id: 1, available: avail, current: context, cancelled: false)
        failed.failed(id: 1)
        #expect(failed.phase == .idle && failed.activeID == nil && failed.initiating == nil)
        failed.failed(id: 1)
        #expect(!failed.succeeded(id: 1) && failed.phase == .idle)
        var stale = DirectActionMachine()
        _ = stale.tap(.report, available: avail, context: context)
        _ = stale.confirm(true, available: avail, current: context)
        _ = stale.begin(id: 1, available: avail, current: context, cancelled: false)
        stale.cancelled(id: 99)
        #expect(stale.activeID == 1)
        stale.cancelled(id: 1)
        #expect(stale.phase == .idle)
        stale.refreshed(id: 1)
        #expect(stale.phase == .idle)
    }

    @Test func resetClearsAConfirmationLeftWhenTheScreenLeaves() {
        var machine = DirectActionMachine()
        _ = machine.tap(.block, available: [.block, .report], context: context)
        machine.reset()
        #expect(machine.phase == .idle && machine.initiating == nil)
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: DirectActionsTests.appSources != nil)) func theSettingsScreenKeepsTheMuteSwitchAddsOnlyTheThreeRowsAndNothingElseCallsThem() {
        let inbox = Self.source("InboxScreens.swift")
        let direct = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct GroupTitleView: View {")
        for token in ["Toggle(\"Mute\", isOn: Binding(get: { muted }, set: { tap($0) }))", ".accessibilityIdentifier(\"direct.settings.mute\")", "@State private var actions = DirectActionMachine()", "private var available: [DirectAction] { DirectChat.actions(thread) }",
                      "ForEach(available, id: \\.self) { action in", "Button(role: action == .unblock ? nil : .destructive) { startAction(action) } label: {", ".frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)",
                      ".accessibilityIdentifier(\"direct.settings.\\(action.rawValue)\")", ".disabled(machine.activeID != nil || actions.busy)", "Button(DirectActionCopy.cancel, role: .cancel) { answer(false) }", ".onDisappear { actions.reset(); asking = nil }",
                      ".task(id: actions.activeID) { await runAction(actions.activeID) }", "actions.begin(id: id, available: available, current: liveContext(), cancelled: Task.isCancelled)",
                      "guard started.accepts(liveContext(), cancelled: Task.isCancelled) else { actions.cancelled(id: id); return }", "_ = actions.confirm(accepted, available: available, current: liveContext())",
                      "try await session.api.run(.messagesBlock, ThreadActionInput(threadId: threadId))", "try await session.api.run(.messagesUnblock, ThreadActionInput(threadId: threadId))", "try await session.api.run(.messagesReport, ThreadActionInput(threadId: threadId))"] {
            #expect(direct.contains(token), "\(token)")
        }
        #expect(direct.components(separatedBy: "toasts.success(DirectActionCopy.done(dispatch.action))").count - 1 == 1)
        #expect(!direct.contains("optimistic") && !direct.contains("retry") && !direct.contains("Task.sleep"))
        for command in [".messagesBlock", ".messagesUnblock", ".messagesReport"] {
            #expect(inbox.components(separatedBy: command).count - 1 == 1, "\(command) is used once, in Direct Settings")
        }
        for name in ["GroupDetailsScreen.swift", "ChatSearchScreen.swift", "MainTabs.swift", "FamilyScreen.swift"] {
            let text = Self.source(name)
            for command in [".messagesBlock", ".messagesUnblock", ".messagesReport", "DirectAction"] { #expect(!text.contains(command), "\(name) \(command)") }
        }
        let requests = Self.section(of: inbox, from: "struct RequestsListScreen: View {", to: "struct NewMessageScreen: View {")
        #expect(!requests.contains("DirectAction") && !requests.contains("messagesBlock") && !requests.contains("messagesReport"))
        let group = Self.section(of: inbox, from: "private struct GroupSettingsScreen: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(!group.isEmpty && !group.contains("DirectAction") && !group.contains("messagesBlock"))
    }

    @Test(.enabled(if: DirectActionsTests.appSources != nil)) func moreIsOfferedForAnyEligibleSettingsRowNotOnlyMute() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("if DirectChat.isOneToOne(conversation.thread), !DirectChat.menu(conversation.thread, muted: muteState.value).isEmpty {"))
        #expect(!inbox.contains("DirectChat.hasMuteRow(conversation.thread, muted: muteState.value)"))
        #expect(inbox.contains("DirectSettingsScreen(threadId: threadId, thread: conversation.thread, mute: $muteState)"))
    }
}
