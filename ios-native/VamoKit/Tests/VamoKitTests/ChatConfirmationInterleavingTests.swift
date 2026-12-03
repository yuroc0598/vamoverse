import Foundation
import Observation
import Testing
@testable import VamoKit

struct ChatConfirmationInterleavingTests {
    private func conversation(_ file: String) throws -> Conversation {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)")
        return try FixtureTests.decode(fixture.data, as: Conversation.self)
    }

    private func session(user: String) -> (ObservedSessionHarness, ChatPresentationHarness) {
        let observed = ObservedSessionHarness(user: user)
        let harness = ChatPresentationHarness(user: { observed.accountUserId }, generation: { observed.signInGeneration }, confirmed: { observed.confirmedGeneration })
        return (observed, harness)
    }

    private func opened(_ harness: ChatPresentationHarness, _ file: String = "messages.read.player.profile-group.json") throws -> GroupReadStart {
        let start = try #require(harness.beginRead())
        harness.complete(start, success: try conversation(file))
        #expect(harness.render().visible)
        return start
    }

    private func closed(_ harness: ChatPresentationHarness) {
        let rendered = harness.render()
        #expect(rendered == Rendered())
        harness.onVisibleChange(rendered.visible)
        #expect(harness.currentContext().userId == nil && harness.beginRead() == nil && harness.conversation == nil)
    }

    @Test func aReloadStartedBeforeABumpCannotConfirmItsOldAccountForTheNewerGeneration() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try opened(harness)
        let reloadGeneration = session.accountReadStarted()
        session.bumpGeneration()
        session.assignAccount("usr_maya", startedAt: reloadGeneration)
        #expect(session.accountUserId == "usr_maya" && session.confirmedGeneration == 0 && session.signInGeneration == 1)
        closed(harness)
        harness.complete(stale, success: try conversation("messages.read.player.profile-group.json"))
        closed(harness)

        let newFlow = session.accountReadStarted()
        #expect(newFlow == 1)
        session.assignAccount("usr_dave", startedAt: newFlow)
        #expect(harness.currentContext() == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try conversation("messages.read.parent.profile-group.json"))
        #expect(harness.render().visible && harness.loadedContext == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
    }

    @Test func aStaleReloadFinishingAfterTheNewFlowConfirmedClosesTheChatAgainAndOnlyANewConfirmationReopensIt() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let oldReload = session.accountReadStarted()
        session.bumpGeneration()
        let newReload = session.accountReadStarted()
        session.assignAccount("usr_dave", startedAt: newReload)
        _ = try opened(harness, "messages.read.parent.profile-group.json")

        session.assignAccount("usr_maya", startedAt: oldReload)
        #expect(session.accountUserId == "usr_maya" && session.confirmedGeneration == 0)
        closed(harness)

        session.assignAccount("usr_dave", startedAt: session.accountReadStarted())
        #expect(harness.currentContext() == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        _ = try opened(harness, "messages.read.parent.profile-group.json")
    }

    @Test func aRefreshAccountStartedBeforeASameUserBumpCannotConfirmTheNewerGenerationEither() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let refreshGeneration = session.accountReadStarted()
        session.bumpGeneration()
        session.assignAccount("usr_maya", startedAt: refreshGeneration)
        closed(harness)
        session.assignAccount("usr_maya", startedAt: session.accountReadStarted())
        _ = try opened(harness, "messages.read.parent.profile-group.json")
        #expect(harness.loadedContext == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
    }

    @Test func aReloadStartedBeforeASignOutCannotResurrectAConfirmedChat() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let reloadGeneration = session.accountReadStarted()
        session.bumpGeneration()
        session.assignAccount(nil)
        closed(harness)
        session.assignAccount("usr_maya", startedAt: reloadGeneration)
        #expect(session.accountUserId == "usr_maya")
        closed(harness)
        session.bumpGeneration()
        session.assignAccount("usr_maya", startedAt: session.accountReadStarted())
        _ = try opened(harness, "messages.read.parent.profile-group.json")
    }

    @Test func theDevSignInOrderingBumpThenCaptureThenConfirmIsConfirmedAndAnEarlierCaptureIsNot() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let earlier = session.accountReadStarted()
        session.bumpGeneration()
        let captured = session.accountReadStarted()
        #expect(earlier == 0 && captured == 1)
        session.assignAccount("usr_dave", startedAt: captured)
        #expect(harness.currentContext().userId == "usr_dave")
        session.assignAccount("usr_dave", startedAt: earlier)
        closed(harness)
    }

    @Test func aMuteTapOrDispatchInTheGapSendsNothingAndAStaleViewCannotDispatchAfterAReconfirmation() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let confirmedBefore = harness.currentContext()
        var machine = MuteMachine()
        _ = machine.tap(true, context: confirmedBefore)
        session.bumpGeneration()
        let gap = harness.currentContext()
        #expect(gap.userId == nil)
        let dispatchedFromOldTap = machine.dispatch(id: 1, current: gap, cancelled: false)
        #expect(dispatchedFromOldTap == nil && machine.phase == .idle)

        var gapMachine = MuteMachine()
        _ = gapMachine.tap(true, context: gap)
        let dispatchedInGap = gapMachine.dispatch(id: 1, current: gap, cancelled: false)
        #expect(dispatchedInGap == nil && gapMachine.phase == .idle)

        var staleMachine = MuteMachine()
        _ = staleMachine.tap(true, context: confirmedBefore)
        session.assignAccount("usr_maya", startedAt: session.accountReadStarted())
        let reconfirmed = harness.currentContext()
        #expect(reconfirmed == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        let staleAfter = staleMachine.dispatch(id: 1, current: reconfirmed, cancelled: false)
        #expect(staleAfter == nil && staleMachine.phase == .idle)

        var fresh = MuteMachine()
        _ = fresh.tap(true, context: reconfirmed)
        let ticket = fresh.dispatch(id: 1, current: reconfirmed, cancelled: false)
        #expect(ticket?.id == 1 && ticket?.context == reconfirmed)
    }
}
