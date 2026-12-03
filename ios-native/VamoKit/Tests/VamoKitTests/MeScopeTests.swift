import Foundation
import Testing
@testable import VamoKit

struct MeScopeTests {
    @Test func theKeyChangesWithTheUserAndWithEachSignIn() {
        let first = MeScope.key(userId: "usr_1", generation: 3)
        #expect(first == MeScope.key(userId: "usr_1", generation: 3))
        #expect(first != MeScope.key(userId: "usr_1", generation: 4))
        #expect(first != MeScope.key(userId: "usr_2", generation: 3))
    }

    @Test func aSnapshotLoadedBeforeASameUserReSignInIsNotShownAfterIt() {
        let before = MeScope.key(userId: "usr_1", generation: 3)
        let after = MeScope.key(userId: "usr_1", generation: 4)
        let held = HeldSnapshot(scope: before, value: 1)
        #expect(held.visible(for: before) == 1)
        #expect(held.visible(for: after) == nil)
    }

    @Test func aLoadStartedBeforeASameUserReSignInCannotCommitOrFailOutAfterIt() {
        let before = MeScope.key(userId: "usr_1", generation: 3)
        let after = MeScope.key(userId: "usr_1", generation: 4)
        var held = HeldSnapshot(scope: before, value: 1)
        let ticket = held.begin(for: before)
        #expect(held.owns(ticket, startedFor: before, current: after) == false)
        #expect(held.complete(ticket, with: 2, startedFor: before, current: after) == nil)
        #expect(held.visible(for: after) == nil)
    }

    @Test func aReadStartedAfterTheReSignInOwnsItself() {
        let before = MeScope.key(userId: "usr_1", generation: 3)
        let after = MeScope.key(userId: "usr_1", generation: 4)
        var held = HeldSnapshot(scope: before, value: 1)
        let ticket = held.begin(for: after)
        #expect(held.owns(ticket, startedFor: after, current: after))
        #expect(held.complete(ticket, with: 9, startedFor: after, current: after) == 9)
        #expect(held.visible(for: before) == nil)
    }

    @Test func aSaveStartedBeforeASameUserReSignInMayNeitherCompleteWriteNorAnnounce() {
        let before = MeScope.key(userId: "usr_1", generation: 3)
        let after = MeScope.key(userId: "usr_1", generation: 4)
        var held = HeldSnapshot(scope: after, value: 7)
        #expect(SaveEffects.mayComplete(startedFor: before, current: after) == false)
        #expect(SaveEffects.mayHandle(startedFor: before, current: after, visible: true) == false)
        #expect(SaveEffects.mayToast(startedFor: before, current: after, visible: true) == false)
        #expect(held.writeThrough(for: before) { $0 = 9 } == false)
        #expect(held.visible(for: after) == 7)
    }

    @Test func aSignInChangeBetweenTheTapAndTheTaskStartSendsNothingAndDiscardsOnlyThatSave() throws {
        let tapped = MeScope.key(userId: "usr_1", generation: 3)
        for current in [MeScope.key(userId: "usr_1", generation: 4), MeScope.key(userId: "usr_2", generation: 3), nil] as [String?] {
            #expect(SaveEffects.maySend(startedFor: tapped, current: current) == false)
        }
        #expect(SaveEffects.maySend(startedFor: tapped, current: tapped))
        var choice = OptimisticChoice(confirmed: FindVisibility.everyone)
        let token = try #require(choice.begin(.none))
        choice.discard(token)
        #expect(choice.isSaving == false && choice.shown == .everyone && choice.confirmed == .everyone)
        let next = try #require(choice.begin(.connections))
        choice.discard(token)
        #expect(choice.isSaving && choice.shown == .connections)
        #expect(choice.finish(next, success: true) == .connections)
    }

    @Test func aSaveNeverStartedForANilViewerIsNeverSent() {
        #expect(SaveEffects.maySend(startedFor: nil, current: nil) == false)
        #expect(SaveEffects.maySend(startedFor: nil, current: MeScope.key(userId: "usr_1", generation: 1)) == false)
    }
}
