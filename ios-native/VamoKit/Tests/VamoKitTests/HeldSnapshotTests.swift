import Foundation
import Testing
@testable import VamoKit

struct HeldSnapshotTests {
    private func details(_ visibility: String = "everyone") throws -> AccountDetails {
        let json = #"{"displayName":"Dave Kim","email":"dave@example.test","phone":null,"phoneText":null,"notifyEmail":true,"notifySms":false,"notifyPush":true,"username":"davekim","findVisibility":"\#(visibility)","city":"Fremont","photoUrl":null}"#
        return try VamoJSON.decoder().decode(AccountDetails.self, from: Data(json.utf8))
    }

    @Test func aFailedRefreshKeepsTheOpenSnapshotVisible() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.finish(ticket, with: nil, for: "usr_1") == false)
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func theLatestStartedRefreshWinsWhenAnOlderOneFinishesLast() {
        var held = HeldSnapshot(scope: "usr_1", value: 0)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        #expect(held.finish(newer, with: 2, for: "usr_1"))
        #expect(held.finish(older, with: 1, for: "usr_1") == false)
        #expect(held.visible(for: "usr_1") == 2)
    }

    @Test func anOlderRefreshFinishingFirstIsAlsoDropped() {
        var held = HeldSnapshot(scope: "usr_1", value: 0)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        #expect(held.finish(older, with: 1, for: "usr_1") == false)
        #expect(held.visible(for: "usr_1") == 0)
        #expect(held.finish(newer, with: 2, for: "usr_1"))
        #expect(held.visible(for: "usr_1") == 2)
    }

    @Test func aReadThatStartedBeforeAConfirmedSaveCannotUndoIt() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let beforeSave = held.begin(for: "usr_1")
        #expect(held.writeThrough(for: "usr_1") { $0 = 5 })
        #expect(held.finish(beforeSave, with: 1, for: "usr_1") == false)
        #expect(held.visible(for: "usr_1") == 5)
        let afterSave = held.begin(for: "usr_1")
        #expect(held.finish(afterSave, with: 6, for: "usr_1"))
        #expect(held.visible(for: "usr_1") == 6)
    }

    @Test func aSaveWithoutAMatchingSnapshotWritesNothing() {
        var empty = HeldSnapshot<Int>()
        #expect(empty.writeThrough(for: "usr_1") { $0 = 5 } == false)
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        #expect(held.writeThrough(for: "usr_2") { $0 = 5 } == false)
        #expect(held.writeThrough(for: nil) { $0 = 5 } == false)
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func aRefreshThatLandsAfterTheViewerChangedIsDropped() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.finish(ticket, with: 2, for: "usr_2") == false)
        #expect(held.finish(ticket, with: 2, for: nil) == false)
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func startingARefreshForAnotherViewerDropsTheFirstViewersSnapshot() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        _ = held.begin(for: "usr_2")
        #expect(held.visible(for: "usr_1") == nil)
        #expect(held.visible(for: "usr_2") == nil)
    }

    @Test func theSnapshotIsNeverShownToAnotherViewerOrASignedOutSession() {
        let held = HeldSnapshot(scope: "usr_1", value: 1)
        #expect(held.visible(for: "usr_2") == nil)
        #expect(held.visible(for: nil) == nil)
    }

    @Test func reopeningOfflineShowsTheSavedWhoCanFindMeValue() throws {
        var held = HeldSnapshot(scope: "usr_1", value: try details("everyone"))
        #expect(held.writeThrough(for: "usr_1") { $0 = $0.replacing(findVisibility: .none) })
        let offline = held.begin(for: "usr_1")
        held.finish(offline, with: nil, for: "usr_1")
        let reopened = try #require(held.visible(for: "usr_1"))
        #expect(reopened.findVisibility == .none)
        #expect(reopened.displayName == "Dave Kim" && reopened.username == "davekim" && reopened.notifyPush && reopened.city == "Fremont")
    }

    @Test func aFailedSaveLeavesTheHeldSnapshotUntouched() throws {
        var held = HeldSnapshot(scope: "usr_1", value: try details("connections"))
        var choice = OptimisticChoice(confirmed: FindVisibility.connections)
        let token = try #require(choice.begin(.none))
        if let saved = choice.finish(token, success: false) { held.writeThrough(for: "usr_1") { $0 = $0.replacing(findVisibility: saved) } }
        #expect(held.visible(for: "usr_1")?.findVisibility == .connections)
        #expect(choice.shown == .connections)
    }

    @Test func aRejectedReadReturnsTheHeldValueNeverItsOwnPayload() {
        var held = HeldSnapshot(scope: "usr_1", value: 0)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        #expect(held.complete(newer, with: 2, startedFor: "usr_1", current: "usr_1") == 2)
        #expect(held.complete(older, with: 1, startedFor: "usr_1", current: "usr_1") == 2)
    }

    @Test func aReadThatStartedBeforeAConfirmedSaveReturnsTheSavedValue() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.writeThrough(for: "usr_1") { $0 = 5 })
        #expect(held.complete(ticket, with: 1, startedFor: "usr_1", current: "usr_1") == 5)
    }

    @Test func aRejectedReadWithNothingHeldHasNothingToReturn() {
        var held = HeldSnapshot<Int>()
        let first = held.begin(for: "usr_1")
        _ = held.begin(for: "usr_1")
        #expect(held.complete(first, with: 9, startedFor: "usr_1", current: "usr_1") == nil)
        #expect(held.visible(for: "usr_1") == nil)
    }

    @Test func aReadFinishingAfterTheViewerChangedReturnsNothing() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.complete(ticket, with: 2, startedFor: "usr_1", current: "usr_2") == nil)
        #expect(held.complete(ticket, with: 2, startedFor: "usr_1", current: nil) == nil)
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func anAppliedReadReturnsItsOwnPayload() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.complete(ticket, with: 2, startedFor: "usr_1", current: "usr_1") == 2)
    }

    @Test func aSaveResultMayOnlyHandleAndToastInItsOwnVisibleRowForItsOwnViewer() {
        #expect(SaveEffects.mayHandle(startedFor: "usr_1", current: "usr_1", visible: true))
        #expect(SaveEffects.mayToast(startedFor: "usr_1", current: "usr_1", visible: true))
        #expect(SaveEffects.mayHandle(startedFor: "usr_1", current: "usr_1", visible: false) == false)
        #expect(SaveEffects.mayToast(startedFor: "usr_1", current: "usr_1", visible: false) == false)
        #expect(SaveEffects.mayHandle(startedFor: "usr_1", current: "usr_2", visible: true) == false)
        #expect(SaveEffects.mayToast(startedFor: "usr_1", current: "usr_2", visible: true) == false)
        #expect(SaveEffects.mayHandle(startedFor: "usr_1", current: nil, visible: true) == false)
        #expect(SaveEffects.mayToast(startedFor: nil, current: nil, visible: true) == false)
    }

    @Test func aLateSaveResultAfterTheViewerChangedMayNotCompleteAtAll() {
        #expect(SaveEffects.mayComplete(startedFor: "usr_1", current: "usr_1"))
        #expect(SaveEffects.mayComplete(startedFor: "usr_1", current: "usr_2") == false)
        #expect(SaveEffects.mayComplete(startedFor: "usr_1", current: nil) == false)
        #expect(SaveEffects.mayComplete(startedFor: nil, current: nil) == false)
    }

    @Test func aLateSaveSuccessOrFailureAfterAViewerChangeWritesAndAnnouncesNothing() {
        var held = HeldSnapshot(scope: "usr_2", value: 7)
        let lateSuccessWrites = SaveEffects.mayComplete(startedFor: "usr_1", current: "usr_2") && held.writeThrough(for: "usr_1") { $0 = 9 }
        #expect(lateSuccessWrites == false)
        #expect(held.visible(for: "usr_2") == 7)
        #expect(SaveEffects.mayHandle(startedFor: "usr_1", current: "usr_2", visible: true) == false)
        #expect(SaveEffects.mayToast(startedFor: "usr_1", current: "usr_2", visible: true) == false)
    }

    @Test func theSupersededErrorIsDistinctFromARealFailure() {
        #expect(APIError.superseded.isSuperseded)
        #expect(APIError(code: "network", message: "offline", status: 0).isSuperseded == false)
        #expect(APIError.superseded.isUnauthorized == false)
    }

    @Test func anOlderReadsFailureIsNotACurrentFailure() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        #expect(held.owns(older, startedFor: "usr_1", current: "usr_1") == false)
        #expect(held.owns(newer, startedFor: "usr_1", current: "usr_1"))
    }

    @Test func anotherViewersFailureIsNeverACurrentFailure() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.owns(ticket, startedFor: "usr_1", current: "usr_2") == false)
        #expect(held.owns(ticket, startedFor: "usr_1", current: nil) == false)
        #expect(held.owns(ticket, startedFor: nil, current: nil) == false)
    }

    @Test func aReadThatFailsAfterAConfirmedSaveStartedAfterItIsNotCurrent() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.writeThrough(for: "usr_1") { $0 = 5 })
        #expect(held.owns(ticket, startedFor: "usr_1", current: "usr_1") == false)
        #expect(held.visible(for: "usr_1") == 5)
    }

    @Test func aGenuineCurrentFailureIsCurrentAndKeepsTheHeldSnapshot() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        #expect(held.owns(ticket, startedFor: "usr_1", current: "usr_1"))
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func aCancelledSuccessCommitsNothingAndLeavesTheNextReadFree() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let cancelled = held.begin(for: "usr_1")
        #expect(held.complete(cancelled, with: 2, startedFor: "usr_1", current: "usr_1", alive: false) == nil)
        #expect(held.visible(for: "usr_1") == 1)
        let next = held.begin(for: "usr_1")
        #expect(held.complete(next, with: 3, startedFor: "usr_1", current: "usr_1", alive: true) == 3)
    }
}
