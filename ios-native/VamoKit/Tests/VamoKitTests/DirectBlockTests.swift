import Testing
@testable import VamoKit

struct DirectBlockTests {
    private func familyThread() -> Conversation.Thread {
        Conversation.Thread(id: "cnv_1f85cc075da24e688ec5120e3b8f39f3", title: "Alex Rivera", kind: "direct",
                            coach: false, canBlock: true, iBlocked: false)
    }

    private func familyContext(userId: String? = "usr_dave") -> GroupContext {
        ChatProfileTap.live(userId: userId, threadId: "cnv_1f85cc075da24e688ec5120e3b8f39f3", signInGeneration: 1, confirmedGeneration: 1)
    }

    @Test func familyViewerSeesBlockAndReportOnTheProviderThread() {
        #expect(DirectChat.actions(familyThread()) == [.block, .report])
    }

    @Test func blockTapThroughConfirmsThenRunsForTheFamilyViewer() {
        let available = DirectChat.actions(familyThread())
        let context = familyContext()
        var machine = DirectActionMachine()
        #expect(machine.tap(.block, available: available, context: context) == .confirm(.block))
        #expect(machine.confirm(true, available: available, current: context) == .run(id: 1))
    }

    @Test func generationNilUserIdKillsTheTapSilently() {
        let stale = ChatProfileTap.live(userId: "usr_dave", threadId: "cnv_1f85cc075da24e688ec5120e3b8f39f3", signInGeneration: 1, confirmedGeneration: 2)
        #expect(stale.userId == nil && !DirectActionGate.contextValid(userId: stale.userId))
        var machine = DirectActionMachine()
        #expect(machine.tap(.block, available: [.block, .report], context: stale) == .none)
        #expect(!machine.busy)
    }

    @Test func dismissingTheConfirmRearmsTheRow() {
        let available = DirectChat.actions(familyThread())
        let context = familyContext()
        var machine = DirectActionMachine()
        #expect(machine.tap(.block, available: available, context: context) == .confirm(.block))
        #expect(machine.confirm(false, available: available, current: context) == .none)
        #expect(!machine.busy)
        #expect(machine.tap(.block, available: available, context: context) == .confirm(.block))
    }

    @Test func muteTapThroughAppliesAndRearmsForTheFamilyViewer() {
        let context = familyContext()
        var machine = MuteMachine()
        #expect(machine.tap(true, context: context) == MuteMachine.Effects(call: true))
        let id = machine.activeID
        #expect(id != nil)
        #expect(machine.dispatch(id: id!, current: context, cancelled: false)?.wanted == true)
        #expect(machine.succeeded(id: id!, muted: true) == MuteMachine.Effects(applied: true, toast: true, refresh: true))
        _ = machine.refreshed(id: id!)
        #expect(machine.activeID == nil)
    }

    @Test func aFailedMuteLeavesTheMachineReconcilingUntilRefreshed() {
        let context = familyContext()
        var machine = MuteMachine()
        _ = machine.tap(true, context: context)
        let id = machine.activeID!
        _ = machine.dispatch(id: id, current: context, cancelled: false)
        _ = machine.failed(id: id)
        #expect(machine.activeID == id)
        _ = machine.refreshed(id: id)
        #expect(machine.activeID == nil)
    }
}
