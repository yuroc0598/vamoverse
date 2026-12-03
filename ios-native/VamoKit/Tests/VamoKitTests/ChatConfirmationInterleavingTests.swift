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

    @Test func aStaleReloadResultCannotPublishAnAccountOrConfirmTheNewerGenerationAndTheNewFlowOpensIt() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try opened(harness)
        let reloadGeneration = session.accountReadStarted()
        session.bumpGeneration()
        session.reloadSucceeded(user: "usr_maya", startedAt: reloadGeneration)
        #expect(session.accountUserId == "usr_maya" && session.confirmedGeneration == 0 && session.signInGeneration == 1)
        closed(harness)
        harness.complete(stale, success: try conversation("messages.read.player.profile-group.json"))
        closed(harness)

        session.reloadSucceeded(user: "usr_dave", startedAt: session.accountReadStarted())
        #expect(harness.currentContext() == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try conversation("messages.read.parent.profile-group.json"))
        #expect(harness.render().visible && harness.loadedContext == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
    }

    @Test func aStaleReloadResultFinishingAfterTheNewFlowConfirmedChangesNothingAndTheNewSessionStaysOpen() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let oldReload = session.accountReadStarted()
        session.bumpGeneration()
        session.reloadSucceeded(user: "usr_dave", startedAt: session.accountReadStarted())
        _ = try opened(harness, "messages.read.parent.profile-group.json")
        let before = harness.render()

        session.reloadSucceeded(user: "usr_maya", startedAt: oldReload)
        #expect(session.accountUserId == "usr_dave" && session.confirmedGeneration == 1 && session.signInGeneration == 1)
        #expect(harness.render() == before && harness.render().visible)
        session.refreshSucceeded(user: "usr_dave", startedAt: oldReload)
        #expect(session.confirmedGeneration == 1 && harness.render() == before)
    }

    @Test func aStaleFailureCannotAlterTheNewerSessionWhileACurrentUnauthorizedAnswerStillSignsOutAndATransientOneStaysClosed() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let oldReload = session.accountReadStarted()
        session.bumpGeneration()
        let newReload = session.accountReadStarted()
        session.reloadSucceeded(user: "usr_dave", startedAt: newReload)
        _ = try opened(harness, "messages.read.parent.profile-group.json")

        session.reloadFailed(startedAt: oldReload, unauthorized: true)
        session.reloadFailed(startedAt: oldReload, unauthorized: false)
        #expect(session.accountUserId == "usr_dave" && session.signInGeneration == 1 && session.confirmedGeneration == 1)
        #expect(harness.render().visible)

        session.reloadFailed(startedAt: newReload, unauthorized: false)
        #expect(session.accountUserId == "usr_dave" && session.signInGeneration == 1 && harness.render().visible)

        session.reloadFailed(startedAt: newReload, unauthorized: true)
        #expect(session.accountUserId == nil && session.signInGeneration == 2)
        closed(harness)
    }

    @Test func aFailedReloadStaysClosedAndOnlyASuccessfulCurrentRefreshOfTheSameUnchangedAccountConfirmsIt() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try opened(harness)
        session.bumpGeneration()
        let signInReload = session.accountReadStarted()
        session.reloadFailed(startedAt: signInReload, unauthorized: false)
        #expect(session.accountUserId == "usr_maya" && session.confirmedGeneration == 0 && session.signInGeneration == 1)
        for _ in 1...3 {
            closed(harness)
            harness.complete(stale, success: try conversation("messages.read.player.profile-group.json"))
        }

        session.refreshSucceeded(user: "usr_other", startedAt: signInReload)
        #expect(session.confirmedGeneration == 0)
        closed(harness)
        session.refreshSucceeded(user: "usr_maya", startedAt: 0)
        #expect(session.confirmedGeneration == 0)
        closed(harness)

        session.refreshSucceeded(user: "usr_maya", startedAt: signInReload)
        #expect(session.accountUserId == "usr_maya" && session.confirmedGeneration == 1)
        #expect(harness.currentContext() == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        harness.complete(stale, success: try conversation("messages.read.player.profile-group.json"))
        #expect(harness.render() == Rendered())
        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try conversation("messages.read.parent.profile-group.json"))
        #expect(harness.render().visible && harness.loadedContext == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
    }

    @Test func aReloadStartedBeforeASignOutCannotResurrectTheSessionOrConfirmAnything() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let reloadGeneration = session.accountReadStarted()
        session.signOut()
        #expect(session.accountUserId == nil && session.signInGeneration == 1)
        closed(harness)
        session.reloadSucceeded(user: "usr_maya", startedAt: reloadGeneration)
        session.reloadFailed(startedAt: reloadGeneration, unauthorized: true)
        #expect(session.accountUserId == nil && session.signInGeneration == 1 && session.confirmedGeneration == 0)
        closed(harness)

        session.bumpGeneration()
        session.reloadSucceeded(user: "usr_maya", startedAt: session.accountReadStarted())
        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try conversation("messages.read.parent.profile-group.json"))
        #expect(harness.render().visible && harness.loadedContext == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2))
    }

    @Test func aDevSignInWhoseResponseIsOvertakenByALaterBumpIsStaleAndOnlyTheCurrentOneConfirms() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        session.bumpGeneration()
        let captured = session.accountReadStarted()
        session.bumpGeneration()
        session.reloadSucceeded(user: "usr_dave", startedAt: captured)
        #expect(session.accountUserId == "usr_maya" && session.confirmedGeneration == 0)
        closed(harness)
        session.reloadSucceeded(user: "usr_dave", startedAt: session.accountReadStarted())
        #expect(harness.currentContext() == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 2))
        _ = try opened(harness, "messages.read.parent.profile-group.json")
    }

    @Test func anOvertakenDevSignInThrowNeverReachesStartOrChangesTheNewerPhaseOrConfirmationWhileACurrentThrowStillReachesTheUnavailableHandling() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        session.bumpGeneration()
        let overtaken = session.accountReadStarted()
        session.bumpGeneration()
        let newer = session.accountReadStarted()
        session.reloadSucceeded(user: "usr_dave", startedAt: newer)
        _ = try opened(harness, "messages.read.parent.profile-group.json")
        let before = harness.render()

        let threwStale = session.devSignInFailed(startedAt: overtaken)
        #expect(!threwStale && !session.unavailableAssigned)
        #expect(session.accountUserId == "usr_dave" && session.confirmedGeneration == 2 && session.signInGeneration == 2)
        #expect(harness.render() == before && harness.render().visible)

        let threwCurrent = session.devSignInFailed(startedAt: newer)
        #expect(threwCurrent && session.unavailableAssigned)
        #expect(session.accountUserId == nil && session.signInGeneration == 2)
        closed(harness)
    }

    @Test func anUnchangedAccountRefreshConfirmsOnlyWhenSignedInAndCurrentAndNeverFromSignedOutUnavailableChangedOrStaleStates() throws {
        let (signedOut, signedOutHarness) = session(user: "usr_maya")
        _ = try opened(signedOutHarness)
        let signedOutRefresh = signedOut.accountReadStarted()
        signedOut.signOut()
        signedOut.refreshSucceeded(user: "usr_maya", startedAt: signedOut.accountReadStarted())
        signedOut.refreshSucceeded(user: "usr_maya", startedAt: signedOutRefresh)
        #expect(signedOut.accountUserId == nil && signedOut.confirmedGeneration == 0)
        closed(signedOutHarness)

        let (unavailable, unavailableHarness) = session(user: "usr_maya")
        _ = try opened(unavailableHarness)
        unavailable.bumpGeneration()
        unavailable.devSignInFailed(startedAt: unavailable.accountReadStarted())
        #expect(unavailable.accountUserId == nil && unavailable.unavailableAssigned)
        unavailable.refreshSucceeded(user: "usr_maya", startedAt: unavailable.accountReadStarted())
        #expect(unavailable.accountUserId == nil && unavailable.confirmedGeneration == 0)
        closed(unavailableHarness)

        let (current, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        current.bumpGeneration()
        let started = current.accountReadStarted()
        current.refreshSucceeded(user: "usr_dave", startedAt: started)
        current.refreshSucceeded(user: "usr_maya", startedAt: 0)
        #expect(current.confirmedGeneration == 0)
        closed(harness)
        current.refreshSucceeded(user: "usr_maya", startedAt: started)
        #expect(current.accountUserId == "usr_maya" && current.confirmedGeneration == 1)
        #expect(harness.currentContext() == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        _ = try opened(harness, "messages.read.parent.profile-group.json")
    }

    @Test func aMuteTapOrDispatchInTheGapSendsNothingAndAStaleViewCannotDispatchAfterAReconfirmation() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try opened(harness)
        let confirmedBefore = harness.currentContext()
        var machine = MuteMachine()
        let muteEpoch = harness.muteState.epoch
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
        session.refreshSucceeded(user: "usr_maya", startedAt: session.accountReadStarted())
        let reconfirmed = harness.currentContext()
        #expect(reconfirmed == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        let staleAfter = staleMachine.dispatch(id: 1, current: reconfirmed, cancelled: false)
        #expect(staleAfter == nil && staleMachine.phase == .idle)

        var fresh = MuteMachine()
        _ = fresh.tap(true, context: reconfirmed)
        let ticket = fresh.dispatch(id: 1, current: reconfirmed, cancelled: false)
        #expect(ticket?.id == 1 && ticket?.context == reconfirmed)
        #expect(harness.muteState.epoch == muteEpoch)
    }
}
