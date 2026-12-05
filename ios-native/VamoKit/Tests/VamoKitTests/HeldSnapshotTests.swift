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
        let m1 = held.finish(ticket, with: nil, for: "usr_1")
        #expect(m1 == false)
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func theLatestStartedRefreshWinsWhenAnOlderOneFinishesLast() {
        var held = HeldSnapshot(scope: "usr_1", value: 0)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        let m2 = held.finish(newer, with: 2, for: "usr_1")
        #expect(m2)
        let m3 = held.finish(older, with: 1, for: "usr_1")
        #expect(m3 == false)
        #expect(held.visible(for: "usr_1") == 2)
    }

    @Test func anOlderRefreshFinishingFirstIsAlsoDropped() {
        var held = HeldSnapshot(scope: "usr_1", value: 0)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        let m4 = held.finish(older, with: 1, for: "usr_1")
        #expect(m4 == false)
        #expect(held.visible(for: "usr_1") == 0)
        let m5 = held.finish(newer, with: 2, for: "usr_1")
        #expect(m5)
        #expect(held.visible(for: "usr_1") == 2)
    }

    @Test func aReadThatStartedBeforeAConfirmedSaveCannotUndoIt() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let beforeSave = held.begin(for: "usr_1")
        let m6 = held.writeThrough(for: "usr_1") { $0 = 5 }
        #expect(m6)
        let m7 = held.finish(beforeSave, with: 1, for: "usr_1")
        #expect(m7 == false)
        #expect(held.visible(for: "usr_1") == 5)
        let afterSave = held.begin(for: "usr_1")
        let m8 = held.finish(afterSave, with: 6, for: "usr_1")
        #expect(m8)
        #expect(held.visible(for: "usr_1") == 6)
    }

    @Test func aSaveWithoutAMatchingSnapshotWritesNothing() {
        var empty = HeldSnapshot<Int>()
        let m9 = empty.writeThrough(for: "usr_1") { $0 = 5 }
        #expect(m9 == false)
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let m10 = held.writeThrough(for: "usr_2") { $0 = 5 }
        #expect(m10 == false)
        let m11 = held.writeThrough(for: nil) { $0 = 5 }
        #expect(m11 == false)
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func aRefreshThatLandsAfterTheViewerChangedIsDropped() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        let m12 = held.finish(ticket, with: 2, for: "usr_2")
        #expect(m12 == false)
        let m13 = held.finish(ticket, with: 2, for: nil)
        #expect(m13 == false)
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
        let m14 = held.writeThrough(for: "usr_1") { $0 = $0.replacing(findVisibility: .none) }
        #expect(m14)
        let offline = held.begin(for: "usr_1")
        held.finish(offline, with: nil, for: "usr_1")
        let reopened = try #require(held.visible(for: "usr_1"))
        #expect(reopened.findVisibility == .none)
        #expect(reopened.displayName == "Dave Kim" && reopened.username == "davekim" && reopened.notifyPush && reopened.city == "Fremont")
    }

    @Test func aFailedSaveLeavesTheHeldSnapshotUntouched() throws {
        var held = HeldSnapshot(scope: "usr_1", value: try details("connections"))
        var choice = OptimisticChoice(confirmed: FindVisibility.connections)
        let m15 = choice.begin(.none)
        let token = try #require(m15)
        if let saved = choice.finish(token, success: false) { held.writeThrough(for: "usr_1") { $0 = $0.replacing(findVisibility: saved) } }
        #expect(held.visible(for: "usr_1")?.findVisibility == .connections)
        #expect(choice.shown == .connections)
    }

    @Test func aRejectedReadReturnsTheHeldValueNeverItsOwnPayload() {
        var held = HeldSnapshot(scope: "usr_1", value: 0)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        let m16 = held.complete(newer, with: 2, startedFor: "usr_1", current: "usr_1")
        #expect(m16 == 2)
        let m17 = held.complete(older, with: 1, startedFor: "usr_1", current: "usr_1")
        #expect(m17 == 2)
    }

    @Test func aReadThatStartedBeforeAConfirmedSaveReturnsTheSavedValue() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        let m18 = held.writeThrough(for: "usr_1") { $0 = 5 }
        #expect(m18)
        let m19 = held.complete(ticket, with: 1, startedFor: "usr_1", current: "usr_1")
        #expect(m19 == 5)
    }

    @Test func aRejectedReadWithNothingHeldHasNothingToReturn() {
        var held = HeldSnapshot<Int>()
        let first = held.begin(for: "usr_1")
        _ = held.begin(for: "usr_1")
        let m20 = held.complete(first, with: 9, startedFor: "usr_1", current: "usr_1")
        #expect(m20 == nil)
        #expect(held.visible(for: "usr_1") == nil)
    }

    @Test func aReadFinishingAfterTheViewerChangedReturnsNothing() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        let m21 = held.complete(ticket, with: 2, startedFor: "usr_1", current: "usr_2")
        #expect(m21 == nil)
        let m22 = held.complete(ticket, with: 2, startedFor: "usr_1", current: nil)
        #expect(m22 == nil)
        #expect(held.visible(for: "usr_1") == 1)
    }

    @Test func anAppliedReadReturnsItsOwnPayload() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        let m23 = held.complete(ticket, with: 2, startedFor: "usr_1", current: "usr_1")
        #expect(m23 == 2)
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
        var lateSuccessWrites = false
        if SaveEffects.mayComplete(startedFor: "usr_1", current: "usr_2") {
            lateSuccessWrites = held.writeThrough(for: "usr_1") { $0 = 9 }
        }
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
        let m24 = held.writeThrough(for: "usr_1") { $0 = 5 }
        #expect(m24)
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
        let m25 = held.complete(cancelled, with: 2, startedFor: "usr_1", current: "usr_1", alive: false)
        #expect(m25 == nil)
        #expect(held.visible(for: "usr_1") == 1)
        let next = held.begin(for: "usr_1")
        let m26 = held.complete(next, with: 3, startedFor: "usr_1", current: "usr_1", alive: true)
        #expect(m26 == 3)
    }

    @Test func anAuthoritativeCompletionReturnsTheFreshReadOnlyWhenItsTicketOwnsTheLoad() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        let owned = held.completeAuthoritative(ticket, with: 7, startedFor: "usr_1", current: "usr_1")
        #expect(owned == 7 && held.visible(for: "usr_1") == 7)
    }

    @Test func aTicketThatLostToALaterPendingLoadCannotSettleFromTheOldCache() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let older = held.begin(for: "usr_1")
        let newer = held.begin(for: "usr_1")
        let warm = held.complete(older, with: 9, startedFor: "usr_1", current: "usr_1")
        #expect(warm == 1, "the existing warm completion still hands back the cached value")
        let strict = held.completeAuthoritative(older, with: 9, startedFor: "usr_1", current: "usr_1")
        #expect(strict == nil && held.visible(for: "usr_1") == 1)
        let winner = held.completeAuthoritative(newer, with: 4, startedFor: "usr_1", current: "usr_1")
        #expect(winner == 4 && held.visible(for: "usr_1") == 4)
    }

    @Test func aTicketThatStartedBeforeAWriteThroughCannotSettleAndTheWriteThroughValueSurvives() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let beforeWrite = held.begin(for: "usr_1")
        let wrote = held.writeThrough(for: "usr_1") { $0 = 5 }
        #expect(wrote)
        let warm = held.complete(beforeWrite, with: 1, startedFor: "usr_1", current: "usr_1")
        #expect(warm == 5, "the warm completion returns the written-through cache")
        let strict = held.completeAuthoritative(beforeWrite, with: 1, startedFor: "usr_1", current: "usr_1")
        #expect(strict == nil && held.visible(for: "usr_1") == 5)
        let afterWrite = held.begin(for: "usr_1")
        let fresh = held.completeAuthoritative(afterWrite, with: 6, startedFor: "usr_1", current: "usr_1")
        #expect(fresh == 6 && held.visible(for: "usr_1") == 6)
    }

    @Test func anAuthoritativeCompletionFailsClosedForAnotherViewerAGenerationChangeOrACancelledRead() {
        var held = HeldSnapshot(scope: "usr_1", value: 1)
        let ticket = held.begin(for: "usr_1")
        let otherViewer = held.completeAuthoritative(ticket, with: 8, startedFor: "usr_1", current: "usr_2")
        #expect(otherViewer == nil)
        let cancelled = held.completeAuthoritative(ticket, with: 8, startedFor: "usr_1", current: "usr_1", alive: false)
        #expect(cancelled == nil)
        let signedOut = held.completeAuthoritative(ticket, with: 8, startedFor: "usr_1", current: nil)
        #expect(signedOut == nil)
        let noViewer = held.completeAuthoritative(ticket, with: 8, startedFor: nil, current: nil)
        #expect(noViewer == nil)
        let mismatch = held.completeAuthoritative(ticket, with: 8, startedFor: "usr_2", current: "usr_1")
        #expect(mismatch == nil && held.visible(for: "usr_1") == 1, "nothing was stored")
    }
}
