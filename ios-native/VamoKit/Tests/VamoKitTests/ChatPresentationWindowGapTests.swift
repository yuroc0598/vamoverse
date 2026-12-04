import Foundation
import Observation
import Testing
@testable import VamoKit

struct ChatPresentationWindowGapTests {
    private func conversation(_ file: String, extra: [[String: Any]] = []) throws -> Conversation {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)")
        let envelope = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        var data = try #require(envelope["data"] as? [String: Any])
        var messages = try #require(data["messages"] as? [[String: Any]])
        messages.append(contentsOf: extra)
        data["messages"] = messages
        return try VamoJSON.decoder().decode(Conversation.self, from: JSONSerialization.data(withJSONObject: data))
    }

    private func oldViewerConversation() throws -> Conversation {
        let provider: [String: Any] = ["id": "msg_p", "kind": "text", "senderName": "Alex Rivera", "senderUsername": "alexrivera", "senderPhotoUrl": "/api/photos/p1", "senderShownAs": "real",
                                       "senderProfile": ["type": "provider", "slug": "alex-rivera"], "body": "Welcome to the clinic", "createdAt": "2026-12-03T10:00:00.000Z", "mine": false, "fromCoach": true, "system": NSNull(), "update": NSNull()]
        return try conversation("messages.read.player.profile-group.json", extra: [provider])
    }

    private func otherViewerConversation() throws -> Conversation {
        try conversation("messages.read.parent.profile-group.json")
    }

    private func session(user: String) -> (ObservedSessionHarness, ChatPresentationHarness) {
        let observed = ObservedSessionHarness(user: user)
        let harness = ChatPresentationHarness(user: { observed.accountUserId }, generation: { observed.signInGeneration }, confirmed: { observed.confirmedGeneration })
        return (observed, harness)
    }

    private func loaded(_ harness: ChatPresentationHarness) throws -> GroupReadStart {
        let start = try #require(harness.beginRead())
        harness.complete(start, success: try oldViewerConversation())
        #expect(harness.render().visible)
        return start
    }

    private func bumped(_ session: ObservedSessionHarness, _ harness: ChatPresentationHarness) {
        session.bumpGeneration()
        let atBump = harness.render()
        #expect(atBump == Rendered())
        harness.onVisibleChange(atBump.visible)
        #expect(harness.conversation == nil && session.accountUserId == "usr_maya")
    }

    @Test func theGapContextCarriesNoViewerSoNothingCanLaunchApplyOrReportInsideIt() throws {
        let (session, harness) = session(user: "usr_maya")
        let before = harness.currentContext()
        session.bumpGeneration()
        let gap = harness.currentContext()
        session.assignAccount("usr_dave")
        let after = harness.currentContext()
        #expect(before == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 0))
        #expect(gap == GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 1))
        #expect(after == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        #expect(!gap.accepts(gap) && !gap.accepts(before) && !gap.accepts(after) && !after.accepts(gap))
        let unconfirmedPair = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1)
        #expect(unconfirmedPair.accepts(unconfirmedPair))
        #expect(GroupContext.live(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1, confirmedGeneration: 0) == gap)
        #expect(GroupContext.live(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1, confirmedGeneration: 1) == unconfirmedPair)
    }

    @Test func aReadCannotStartInTheGapNoMatterHowOftenTheSameOldAccountAndNewGenerationPairIsSampledAndBurnsNoMuteEpoch() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try loaded(harness)
        bumped(session, harness)
        let epoch = harness.muteState.epoch
        for _ in 1...4 {
            #expect(harness.beginRead() == nil)
            #expect(harness.currentContext().userId == nil && session.accountUserId == "usr_maya")
            #expect(harness.render() == Rendered())
        }
        #expect(harness.muteState.epoch == epoch)
    }

    @Test func differentUserNothingPublishesInTheGapAndOnlyAFreshReadAfterTheConfirmationShowsTheNewViewersContent() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loaded(harness)
        bumped(session, harness)
        harness.complete(stale, success: try otherViewerConversation())
        #expect(harness.render() == Rendered() && harness.conversation == nil)
        #expect(harness.beginRead() == nil)

        session.assignAccount("usr_dave")
        #expect(harness.render() == Rendered())
        let fresh = try #require(harness.beginRead())
        #expect(fresh.context == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        harness.complete(stale, success: try oldViewerConversation())
        #expect(harness.render() == Rendered())
        harness.complete(fresh, success: try otherViewerConversation())
        let after = harness.render()
        #expect(after.visible && !after.names.contains("Marian Old") && !after.names.contains("Alex Rivera"))
        #expect(harness.loadedContext == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
    }

    @Test func sameUserTheOldSnapshotStaysHiddenThroughTheGapAndTheFreshReadAfterTheConfirmationIsTheOnlyWayBack() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loaded(harness)
        bumped(session, harness)
        #expect(harness.beginRead() == nil)
        harness.complete(stale, success: try oldViewerConversation())
        #expect(harness.render() == Rendered())
        session.assignAccount("usr_maya")
        harness.complete(stale, success: try oldViewerConversation())
        #expect(harness.render() == Rendered())
        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try otherViewerConversation())
        #expect(harness.render().visible && harness.loadedContext == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
    }

    @Test func aStale401ForAReadStartedBeforeTheBumpCannotReportInTheGapOrAfterwardsAndAStaleDenialCannotPublish() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loaded(harness)
        bumped(session, harness)
        let unauthorized = APIError(code: "unauthorized", message: "Please sign in.", status: 401)
        #expect(!GroupReadGate.mayReportError(stale, current: harness.currentContext(), cancelled: false, gate: harness.readGate, mute: harness.muteState))
        let inGap = harness.complete(stale, failure: unauthorized)
        #expect(inGap == .clearedStale || inGap == .dropped)
        #expect(harness.handled.isEmpty)
        let denialInGap = harness.complete(stale, failure: APIError(code: "not_found", message: "m", status: 404))
        #expect(denialInGap == .clearedStale || denialInGap == .dropped)
        #expect(harness.handled.isEmpty && harness.failed == nil && harness.render() == Rendered())
        session.assignAccount("usr_dave")
        let afterAssignment = harness.complete(stale, failure: unauthorized)
        #expect(afterAssignment == .clearedStale || afterAssignment == .dropped)
        #expect(harness.handled.isEmpty && harness.render() == Rendered())
    }

    @Test func aFailedAccountReloadKeepsTheConversationClosedAcrossPollsUntilTheAccountIsConfirmed() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loaded(harness)
        bumped(session, harness)
        for _ in 1...5 {
            #expect(harness.beginRead() == nil)
            harness.complete(stale, success: try oldViewerConversation())
            #expect(harness.render() == Rendered() && harness.conversation == nil && harness.loadedContext == nil)
        }
        #expect(session.accountUserId == "usr_maya" && session.confirmedGeneration == 0 && session.signInGeneration == 1)
        session.bumpGeneration()
        #expect(harness.beginRead() == nil && harness.render() == Rendered())
        session.assignAccount("usr_maya")
        let reopened = try #require(harness.beginRead())
        #expect(reopened.context == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2))
        harness.complete(reopened, success: try otherViewerConversation())
        #expect(harness.render().visible)
    }

    @Test func signOutKeepsEverythingClosedAndAFreshReadAfterTheNextConfirmedSignInOpensIt() throws {
        let (session, harness) = session(user: "usr_maya")
        let stale = try loaded(harness)
        session.bumpGeneration()
        session.assignAccount(nil)
        #expect(harness.render() == Rendered() && harness.beginRead() == nil)
        harness.complete(stale, success: try oldViewerConversation())
        #expect(harness.render() == Rendered())
        session.bumpGeneration()
        #expect(harness.beginRead() == nil)
        session.assignAccount("usr_maya")
        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try otherViewerConversation())
        #expect(harness.render().visible)
    }

    @Test func aCurrentDenialAfterTheConfirmationStillClearsAndATransientFailureStaysInert() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try loaded(harness)
        bumped(session, harness)
        session.assignAccount("usr_maya")
        let fresh = try #require(harness.beginRead())
        harness.complete(fresh, success: try otherViewerConversation())
        let transient = try #require(harness.beginRead())
        #expect(harness.complete(transient, failure: APIError(code: "unavailable", message: "m", status: 503)) == .reported)
        #expect(harness.render().visible && harness.render().actions.allSatisfy { $0 == .inert })
        let denial = try #require(harness.beginRead())
        #expect(harness.complete(denial, failure: APIError(code: "not_found", message: "m", status: 404)) == .denialCleared)
        #expect(harness.render() == Rendered() && harness.conversation == nil)
    }

    @Test func theControlWithoutTheConfirmationWouldAcceptTheReadInTheGapAsBefore() throws {
        let (session, harness) = session(user: "usr_maya")
        _ = try loaded(harness)
        session.bumpGeneration()
        let unconfirmed = GroupContext(userId: session.accountUserId, threadId: "cnv_1", signInGeneration: session.signInGeneration)
        var gate = LatestReadGate()
        var mute = MuteState()
        let start = GroupReadStart(context: unconfirmed, sequence: gate.begin(), muteToken: mute.begin())
        #expect(GroupReadGate.mayApplyData(start, current: unconfirmed, cancelled: false, gate: gate))
        #expect(!GroupReadGate.mayApplyData(start, current: harness.currentContext(), cancelled: false, gate: gate))
        #expect(!GroupReadGate.mayReportError(start, current: harness.currentContext(), cancelled: false, gate: gate, mute: mute))
    }
}
