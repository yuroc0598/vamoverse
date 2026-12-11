import Foundation
import Testing
@testable import VamoKit

struct DirectActionsTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func appSource(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: DirectActionsTests.appSources != nil)) func theBlockRowAlwaysReachesItsHandlerAndEveryDeadTapSaysSo() {
        let inbox = Self.appSource("InboxScreens.swift")
        #expect(inbox.contains("ForEach(available, id: \\.self) { action in"))
        #expect(inbox.contains(".buttonStyle(.borderless)\n                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))\n                .accessibilityIdentifier(\"direct.settings.\\(action.rawValue)\")"))
        #expect(!inbox.contains(".disabled(machine.activeID"))
        #expect(!inbox.contains(".disabled(actions.busy"))
        #expect(inbox.contains("guard !muteFlip.busy, !actions.busy || (actions.confirming != nil && asking == nil) else { return }"))
        #expect(inbox.contains("toasts.warn(\"That didn’t go through — please try again.\")"))
        #expect(inbox.contains(".task(id: contextValid) { if !contextValid { await session.reload() } }"))
    }

    private func thread(kind: String = "direct", coach: Bool? = false, canBlock: Bool? = nil, iBlocked: Bool? = nil, title: String = "Alex Rivera") -> Conversation.Thread {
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
        let theirBlock = Conversation.Thread(id: "cnv_1", title: "Alex Rivera", kind: "direct", coach: false, cantSend: "Alex Rivera isn’t taking messages from you.", canBlock: false, iBlocked: false)
        #expect(DirectChat.actions(theirBlock) == [.report])
        let viewerBlockNoFlag = Conversation.Thread(id: "cnv_1", title: "Alex Rivera", kind: "direct", coach: false, cantSend: "You blocked Alex Rivera.")
        #expect(DirectChat.actions(viewerBlockNoFlag) == [.report])
    }

    @Test func groupAndUnknownKindsNeverGetTheseActionsAndOneToOneStaysOutOfRequests() {
        for kind in ["offering", "event", "group", "mystery", ""] {
            #expect(DirectChat.actions(thread(kind: kind, canBlock: true, iBlocked: false)).isEmpty)
            #expect(DirectChat.menu(thread(kind: kind, canBlock: true, iBlocked: false), muted: false).isEmpty)
        }
    }

    @Test func theRoleIsTheCoachToFamilyBranchOnlyForADirectThreadTheViewerCoachesAndAnythingUnknownIsNil() {
        #expect(DirectChat.role(thread(kind: "direct", coach: true)) == .coachToFamily)
        #expect(DirectChat.role(thread(kind: "direct", coach: false)) == .person)
        #expect(DirectChat.role(thread(kind: "pair", coach: true)) == .person)
        #expect(DirectChat.role(thread(kind: "pair", coach: false)) == .person)
        #expect(DirectChat.role(thread(kind: "pair", coach: nil)) == .person)
        #expect(DirectChat.role(thread(kind: "direct", coach: nil)) == nil)
        for kind in ["offering", "event", "group", "mystery", ""] { #expect(DirectChat.role(thread(kind: kind, coach: true)) == nil) }
    }

    @Test func anUnknownDirectRoleOffersNoActionAndNeverDefaultsToABranchWhilePairNeedsNoRole() {
        #expect(DirectChat.actions(thread(kind: "direct", coach: nil, canBlock: true, iBlocked: false)).isEmpty)
        #expect(DirectChat.menu(thread(kind: "direct", coach: nil, canBlock: true, iBlocked: false), muted: nil).isEmpty)
        #expect(DirectChat.menu(thread(kind: "direct", coach: nil), muted: false) == [.settings])
        #expect(DirectChat.actions(thread(kind: "pair", coach: nil, canBlock: true, iBlocked: false)) == [.block, .report])
    }

    @Test func copyTitlesAreTheNameQuestionAndOnlyBlockAndReportAskFirst() {
        #expect(DirectActionCopy.label(.block) == "Block" && DirectActionCopy.label(.unblock) == "Unblock" && DirectActionCopy.label(.report) == "Report")
        #expect(DirectActionCopy.title(.block, name: "Alex Rivera") == "Block Alex Rivera?")
        #expect(DirectActionCopy.title(.report, name: "Alex Rivera") == "Report Alex Rivera?")
        #expect(DirectActionCopy.title(.unblock, name: "Alex Rivera") == nil)
        #expect(DirectAction.block.needsConfirmation && DirectAction.report.needsConfirmation && !DirectAction.unblock.needsConfirmation)
        #expect(DirectActionCopy.done(.block) == "Blocked." && DirectActionCopy.done(.unblock) == "Unblocked." && DirectActionCopy.done(.report) == "Reported. They can’t reach you now.")
        #expect(DirectActionCopy.cancel == "Cancel")
    }

    @Test func personMessagesAreTheSharedCopyAndReportStatesNoBlock() {
        #expect(DirectActionCopy.message(.block, name: "Maya Chen", role: .person) == "Messages from this account will be blocked.")
        #expect(DirectActionCopy.message(.report, name: "Maya Chen", role: .person) == "We’ll take a look.")
        #expect(DirectActionCopy.message(.unblock, name: "Maya Chen", role: .person) == "You’ll be able to message, book and invite each other again.")
    }

    @Test func aTapWithoutAConfirmedUserIdIssuesNothingAndLeavesTheMachineIdle() {
        var machine = DirectActionMachine()
        let avail: [DirectAction] = [.block, .report]
        let unconfirmed = GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 1)
        let blocked = (machine.tap(.block, available: avail, context: unconfirmed) == .none)
        #expect(blocked)
        #expect(machine.phase == .idle && machine.initiating == nil && !machine.busy)
        let reported = (machine.tap(.report, available: avail, context: unconfirmed) == .none)
        #expect(reported)
        let unblocked = (machine.tap(.unblock, available: [.unblock], context: unconfirmed) == .none)
        #expect(unblocked)
        #expect(machine.phase == .idle)
    }

    @Test func coachToFamilyMessagesUseTheSharedCopyAndReportStatesNoBlock() {
        #expect(DirectActionCopy.message(.block, name: "Dana Cruz", role: .coachToFamily) == "Messages from this account will be blocked.")
        #expect(DirectActionCopy.message(.report, name: "Dana Cruz", role: .coachToFamily) == "We’ll take a look.")
        #expect(DirectActionCopy.message(.unblock, name: "Dana Cruz", role: .coachToFamily) == "You’ll be able to message, book and invite each other again.")
    }

    @Test func noMessageUsesTheOldClientListWordingAndNoReportMessageImpliesBlock() {
        for role in [DirectRole.person, .coachToFamily] {
            for action in [DirectAction.block, .report] {
                let text = DirectActionCopy.message(action, name: "Sam", role: role) ?? ""
                #expect(!text.contains("client list") && !text.contains("We’ll look at it") && !text.contains("reach you"))
            }
            let report = DirectActionCopy.message(.report, name: "Sam", role: role) ?? ""
            #expect(!report.contains("block") && !report.contains("Block"))
        }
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
        let outcome1 = (machine.tap(.block, available: avail, context: context) == .confirm(.block))
        #expect(outcome1)
        #expect(machine.confirming == .block && machine.busy && machine.activeID == nil)
        let outcome2 = (machine.confirm(false, available: avail, current: context) == .none)
        #expect(outcome2)
        #expect(machine.phase == .idle && machine.initiating == nil && !machine.busy)
    }

    @Test func confirmStartsExactlyOneCallAndASecondTapOrConfirmWhileBusyDoesNothing() {
        var machine = DirectActionMachine()
        let avail: [DirectAction] = [.block, .report]
        _ = machine.tap(.block, available: avail, context: context)
        let outcome3 = (machine.tap(.report, available: avail, context: context) == .none)
        #expect(outcome3)
        let outcome4 = (machine.tap(.block, available: avail, context: context) == .none)
        #expect(outcome4)
        let outcome5 = (machine.confirm(true, available: avail, current: context) == .run(id: 1))
        #expect(outcome5)
        #expect(machine.activeID == 1)
        let outcome6 = (machine.confirm(true, available: avail, current: context) == .none)
        #expect(outcome6)
        let outcome7 = (machine.tap(.report, available: avail, context: context) == .none)
        #expect(outcome7)
        let dispatch = machine.begin(id: 1, available: avail, current: context, cancelled: false)
        #expect(dispatch == DirectActionMachine.Dispatch(id: 1, action: .block, context: context))
        let outcome8 = (machine.begin(id: 1, available: avail, current: context, cancelled: false) == nil)
        #expect(outcome8)
        let outcome9 = (machine.tap(.report, available: avail, context: context) == .none)
        #expect(outcome9)
        let outcome10 = (machine.succeeded(id: 1) && machine.phase == .reconciling(id: 1))
        #expect(outcome10)
        let outcome11 = (!machine.succeeded(id: 1))
        #expect(outcome11)
        machine.refreshed(id: 1)
        #expect(machine.phase == .idle)
        let outcome12 = (machine.tap(.report, available: avail, context: context) == .confirm(.report))
        #expect(outcome12)
    }

    @Test func aResultOrAPostRefreshForAnotherRequestNeverMovesTheMachine() {
        var machine = DirectActionMachine()
        let avail: [DirectAction] = [.block, .report]
        _ = machine.tap(.block, available: avail, context: context)
        _ = machine.confirm(true, available: avail, current: context)
        _ = machine.begin(id: 1, available: avail, current: context, cancelled: false)
        #expect(machine.phase == .inFlight(id: 1, action: .block))
        let wrongSuccess = machine.succeeded(id: 2)
        #expect(!wrongSuccess)
        #expect(machine.phase == .inFlight(id: 1, action: .block))
        let wrongFailure = machine.failed(id: 2)
        #expect(!wrongFailure)
        #expect(machine.phase == .inFlight(id: 1, action: .block))
        let rightSuccess = machine.succeeded(id: 1)
        #expect(rightSuccess && machine.phase == .reconciling(id: 1))
        machine.refreshed(id: 2)
        #expect(machine.phase == .reconciling(id: 1))
        machine.cancelled(id: 2)
        #expect(machine.phase == .reconciling(id: 1))
        machine.refreshed(id: 1)
        #expect(machine.phase == .idle && machine.initiating == nil)
    }

    @Test func aMuteInFlightRefusesEveryActionTapAtTheMachineEntry() {
        var machine = DirectActionMachine()
        for action in [DirectAction.block, .report, .unblock] {
            let outcome13 = (machine.tap(action, available: [.block, .unblock, .report], context: context, muteBusy: true) == .none && machine.phase == .idle)
            #expect(outcome13)
        }
        let outcome14 = (machine.tap(.report, available: [.report], context: context, muteBusy: false) == .confirm(.report))
        #expect(outcome14)
    }

    @Test func unblockHasNoConfirmationAndRunsDirectly() {
        var machine = DirectActionMachine()
        let outcome15 = (machine.tap(.unblock, available: [.unblock, .report], context: context) == .run(id: 1))
        #expect(outcome15)
        #expect(machine.confirming == nil && machine.activeID == 1)
    }

    @Test func anActionTheCurrentStateDoesNotOfferIsRefusedAtTapConfirmAndBegin() {
        var machine = DirectActionMachine()
        let outcome16 = (machine.tap(.block, available: [.unblock, .report], context: context) == .none && machine.phase == .idle)
        #expect(outcome16)
        let outcome17 = (machine.tap(.unblock, available: [.report], context: context) == .none)
        #expect(outcome17)
        _ = machine.tap(.block, available: [.block, .report], context: context)
        let outcome18 = (machine.confirm(true, available: [.unblock, .report], current: context) == .none && machine.phase == .idle)
        #expect(outcome18)
        _ = machine.tap(.unblock, available: [.unblock, .report], context: context)
        let outcome19 = (machine.begin(id: 1, available: [.block, .report], current: context, cancelled: false) == nil && machine.phase == .idle)
        #expect(outcome19)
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
        let outcome20 = (machine.tap(.report, available: [.report], context: unconfirmed) == .none && machine.phase == .idle)
        #expect(outcome20)
    }

    @Test func aFailureOrACancelledResultLeavesNoPendingStateAndNeverReplays() {
        let avail: [DirectAction] = [.block, .report]
        var failed = DirectActionMachine()
        _ = failed.tap(.report, available: avail, context: context)
        _ = failed.confirm(true, available: avail, current: context)
        _ = failed.begin(id: 1, available: avail, current: context, cancelled: false)
        let outcome21 = (failed.failed(id: 1))
        #expect(outcome21)
        #expect(failed.phase == .reconciling(id: 1) && failed.busy && failed.activeID == 1)
        let outcome22 = (failed.tap(.report, available: avail, context: context) == .none)
        #expect(outcome22)
        let outcome23 = (!failed.failed(id: 1) && !failed.succeeded(id: 1) && failed.phase == .reconciling(id: 1))
        #expect(outcome23)
        failed.refreshed(id: 1)
        #expect(failed.phase == .idle && failed.activeID == nil && failed.initiating == nil && !failed.busy)
        let outcome24 = (failed.tap(.report, available: avail, context: context) == .confirm(.report))
        #expect(outcome24)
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
                      "let actionTaskID = actions.activeID", ".task(id: actionTaskID) { await runAction(actionTaskID) }", ".task(id: DirectChat.role(thread) == nil) { if DirectChat.role(thread) == nil { await reconcile(liveContext()) } }", "guard machine.activeID == nil, !actions.busy || (actions.confirming != nil && asking == nil) else { return }", "muteBusy: machine.activeID != nil", "private func tap(_ wanted: Bool) {\n        guard !actions.busy else { return }", ".alert(asking.flatMap { DirectActionCopy.title($0, name: confirmName) } ?? \"\"", "} message: {\n            if let asking, let role = DirectChat.role(thread), let text = DirectActionCopy.message(asking, name: confirmName, role: role) { Text(text) }", "private var confirmName: String { DirectChat.settingsSubtitle(thread) ?? thread.title }", "actions.begin(id: id, available: available, current: liveContext(), cancelled: Task.isCancelled)",
                      "guard started.accepts(liveContext(), cancelled: Task.isCancelled) else { actions.cancelled(id: id); return }", "_ = actions.confirm(accepted, available: available, current: liveContext())",
                      "try await session.api.run(.messagesBlock, ThreadActionInput(threadId: threadId))", "try await session.api.run(.messagesUnblock, ThreadActionInput(threadId: threadId))", "try await session.api.run(.messagesReport, ThreadActionInput(threadId: threadId))"] {
            #expect(direct.contains(token), "\(token)")
        }
        #expect(direct.components(separatedBy: "toasts.success(DirectActionCopy.done(dispatch.action))").count - 1 == 1)
        let failure = Self.section(of: direct, from: "} catch {", to: "private func tap(_ wanted: Bool) {")
        let outcome25 = (failure.contains("_ = actions.failed(id: id)") && failure.contains("await reconcile(started)\n            actions.refreshed(id: id)"))
        #expect(outcome25)
        let outcome26 = (!failure.contains("actions.reset()") && !failure.contains("actions.cancelled(id: id)\n            session.handle"))
        #expect(outcome26)
        #expect(!direct.contains("DirectActionCopy.confirm(") && !direct.contains("client list"))
        #expect(!direct.contains("optimistic") && !direct.contains("retry") && !direct.contains("Task.sleep"))
        for command in [".messagesBlock", ".messagesUnblock", ".messagesReport,"] {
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
    }
}
