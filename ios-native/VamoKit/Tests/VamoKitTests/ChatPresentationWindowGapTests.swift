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
        let harness = ChatPresentationHarness(user: { observed.accountUserId }, generation: { observed.signInGeneration })
        return (observed, harness)
    }

    private func bumpedWithTheOldAccountStillInPlace() throws -> (ObservedSessionHarness, ChatPresentationHarness) {
        let (session, harness) = session(user: "usr_maya")
        let first = try #require(harness.beginRead())
        harness.complete(first, success: try oldViewerConversation())
        #expect(harness.render().visible)
        session.bumpGeneration()
        let atBump = harness.render()
        #expect(atBump == Rendered())
        harness.onVisibleChange(atBump.visible)
        #expect(harness.conversation == nil && session.accountUserId == "usr_maya")
        return (session, harness)
    }

    @Test func knownGapTheGatesAcceptADifferentViewersFixtureForAReadStartedBetweenTheBumpAndTheAccountAssignmentAndShowItUnderTheOldIdentity() throws {
        let (session, harness) = try bumpedWithTheOldAccountStillInPlace()
        let inWindow = try #require(harness.beginRead())
        #expect(inWindow.context == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(GroupReadGate.mayApplyData(inWindow, current: harness.currentContext(), cancelled: false, gate: harness.readGate))
        #expect(!ChatRead.clearsStale(inWindow, current: harness.currentContext(), cancelled: false, gate: harness.readGate))

        harness.complete(inWindow, success: try otherViewerConversation())
        let during = harness.render()
        #expect(during.visible)
        #expect(during.names.contains("Breezy Jackrabbit") && during.names.contains("Dave Kim") == false)
        #expect(harness.loadedContext == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(ChatRead.visible(loaded: harness.loadedContext, current: harness.currentContext()))
        harness.aliasCardMessage = "msg_x"
        harness.returnFocus = "msg_x"
        harness.showSettings = true
        harness.menuOpen = true

        let fired = FireCount()
        withObservationTracking { _ = harness.render() } onChange: { fired.count += 1 }
        session.assignAccount("usr_dave")
        #expect(fired.count == 1)
        let after = harness.render()
        #expect(after == Rendered())
        harness.onVisibleChange(after.visible)
        #expect(harness.conversation == nil && harness.loadedContext == nil && harness.aliasCardMessage == nil && harness.returnFocus == nil && !harness.showSettings && !harness.menuOpen && harness.failed == nil)

        let fresh = try #require(harness.beginRead())
        #expect(fresh.context == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        harness.complete(fresh, success: try otherViewerConversation())
        #expect(harness.render().visible)
    }

    @Test func knownGapAnUnauthorizedAnswerForAReadStartedInTheWindowIsReportedByTheCurrentGatesAndThenEverythingIsClearedWhenTheAccountChanges() throws {
        let (session, harness) = try bumpedWithTheOldAccountStillInPlace()
        let inWindow = try #require(harness.beginRead())
        let unauthorized = APIError(code: "unauthorized", message: "Please sign in.", status: 401)
        #expect(GroupReadGate.mayReportError(inWindow, current: harness.currentContext(), cancelled: false, gate: harness.readGate, mute: harness.muteState))
        let effect = harness.complete(inWindow, failure: unauthorized)
        #expect(effect == .reported)
        #expect(harness.handled == [unauthorized])
        #expect(harness.render() == Rendered())

        session.assignAccount("usr_dave")
        #expect(harness.render() == Rendered())
        harness.onVisibleChange(harness.render().visible)
        #expect(harness.conversation == nil && harness.loadedContext == nil && harness.aliasCardMessage == nil && !harness.showSettings)
    }

    @Test func aDenialForAReadStartedInTheWindowClearsThroughTheCurrentDenialRuleAndNothingStaysActionable() throws {
        let (session, harness) = try bumpedWithTheOldAccountStillInPlace()
        let first = try #require(harness.beginRead())
        harness.complete(first, success: try oldViewerConversation())
        #expect(harness.render().visible)
        let second = try #require(harness.beginRead())
        let effect = harness.complete(second, failure: APIError(code: "not_found", message: "Conversation not found.", status: 404))
        #expect(effect == .denialCleared)
        #expect(harness.render() == Rendered() && harness.conversation == nil && harness.failed?.status == 404)
        session.assignAccount("usr_dave")
        #expect(harness.render() == Rendered())
    }

    @Test func aReadStartedInTheWindowButDeliveredAfterTheAccountAssignmentIsDroppedAndClearsAndAnOldBearerErrorCannotReport() throws {
        let (session, harness) = try bumpedWithTheOldAccountStillInPlace()
        let successStart = try #require(harness.beginRead())
        session.assignAccount("usr_dave")
        #expect(!GroupReadGate.mayApplyData(successStart, current: harness.currentContext(), cancelled: false, gate: harness.readGate))
        harness.complete(successStart, success: try otherViewerConversation())
        #expect(harness.render() == Rendered() && harness.conversation == nil)

        let errorStart = try #require(harness.beginRead())
        session.bumpGeneration()
        session.assignAccount("usr_maya")
        let effect = harness.complete(errorStart, failure: APIError(code: "unauthorized", message: "m", status: 401))
        #expect(effect == .clearedStale)
        #expect(harness.handled.isEmpty)
        #expect(harness.render() == Rendered())
    }

    @Test func theWindowIsExactlyTheIntervalWhereGenerationIsNewButTheAccountIsStillTheOldOne() throws {
        let (session, harness) = session(user: "usr_maya")
        let before = harness.currentContext()
        session.bumpGeneration()
        let window = harness.currentContext()
        session.assignAccount("usr_dave")
        let after = harness.currentContext()
        #expect(before == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 0))
        #expect(window == GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(after == GroupContext(userId: "usr_dave", threadId: "cnv_1", signInGeneration: 1))
        #expect(window.userId == before.userId && window.signInGeneration != before.signInGeneration)
        #expect(window.accepts(window) && !window.accepts(before) && !window.accepts(after) && !after.accepts(window))
    }
}
