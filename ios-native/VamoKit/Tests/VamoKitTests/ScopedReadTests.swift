import Foundation
import Testing
@testable import VamoKit

struct ScopedReadTests {
    @Test func aReadAppliesOnlyForItsOwnProviderAndTheLatestTicket() {
        var read = ScopedRead<Int>()
        let first = read.begin(for: "usr_1")
        let second = read.begin(for: "usr_1")
        let m1 = read.finish(first, with: 1, startedFor: "usr_1", current: "usr_1")
        #expect(m1 == false)
        let m2 = read.finish(second, with: 2, startedFor: "usr_1", current: "usr_1")
        #expect(m2)
        #expect(read.visible(for: "usr_1") == 2)
    }

    @Test func aResultIsNeverShownToAnotherProviderOrASignedOutSession() {
        var read = ScopedRead<Int>()
        let ticket = read.begin(for: "usr_1")
        read.finish(ticket, with: 1, startedFor: "usr_1", current: "usr_1")
        #expect(read.visible(for: "usr_2") == nil)
        #expect(read.visible(for: nil) == nil)
    }

    @Test func aLateResultAfterTheViewerChangedIsDropped() {
        var read = ScopedRead<Int>()
        let ticket = read.begin(for: "usr_1")
        let m3 = read.finish(ticket, with: 1, startedFor: "usr_1", current: "usr_2")
        #expect(m3 == false)
        let m4 = read.finish(ticket, with: 1, startedFor: "usr_1", current: nil)
        #expect(m4 == false)
        #expect(read.visible(for: "usr_1") == nil)
    }

    @Test func startingForAnotherProviderDropsThePreviousResult() {
        var read = ScopedRead<Int>()
        let first = read.begin(for: "usr_1")
        read.finish(first, with: 1, startedFor: "usr_1", current: "usr_1")
        _ = read.begin(for: "usr_2")
        #expect(read.visible(for: "usr_1") == nil)
        #expect(read.visible(for: "usr_2") == nil)
    }

    @Test func aFailedRefreshKeepsThePreviousResultForTheSameProvider() {
        var read = ScopedRead<Int>()
        let first = read.begin(for: "usr_1")
        read.finish(first, with: 1, startedFor: "usr_1", current: "usr_1")
        let failing = read.begin(for: "usr_1")
        #expect(read.owns(failing, startedFor: "usr_1", current: "usr_1"))
        #expect(read.visible(for: "usr_1") == 1)
    }

    @Test func anOlderFailureIsNotCurrent() {
        var read = ScopedRead<Int>()
        let older = read.begin(for: "usr_1")
        _ = read.begin(for: "usr_1")
        #expect(read.owns(older, startedFor: "usr_1", current: "usr_1") == false)
    }

    @Test func theScopeChangesWithTheProviderAndWithEachSignIn() {
        let first = SessionScope.key(userId: "usr_1", generation: 3)
        #expect(first == SessionScope.key(userId: "usr_1", generation: 3))
        #expect(first != SessionScope.key(userId: "usr_1", generation: 4))
        #expect(first != SessionScope.key(userId: "usr_2", generation: 3))
    }

    @Test func dataFromBeforeASameProviderReSignInIsNeitherShownNorAccepted() {
        let before = SessionScope.key(userId: "usr_1", generation: 3)
        let after = SessionScope.key(userId: "usr_1", generation: 4)
        var read = ScopedRead<Int>()
        let first = read.begin(for: before)
        read.finish(first, with: 1, startedFor: before, current: before)
        #expect(read.visible(for: before) == 1)
        #expect(read.visible(for: after) == nil)
        let late = read.begin(for: before)
        let m5 = read.finish(late, with: 2, startedFor: before, current: after)
        #expect(m5 == false)
        #expect(read.visible(for: after) == nil)
    }

    @Test func anErrorFromBeforeAReSignInOrFromAnotherProviderIsNeverDelivered() {
        let before = SessionScope.key(userId: "usr_1", generation: 3)
        let after = SessionScope.key(userId: "usr_1", generation: 4)
        var read = ScopedRead<Int>()
        let ticket = read.begin(for: before)
        #expect(read.owns(ticket, startedFor: before, current: after) == false)
        #expect(read.owns(ticket, startedFor: before, current: SessionScope.key(userId: "usr_2", generation: 3)) == false)
        #expect(read.owns(ticket, startedFor: before, current: nil) == false)
        #expect(read.owns(ticket, startedFor: before, current: before))
    }

    @Test func aReadStartedAfterTheReSignInOwnsItself() {
        let before = SessionScope.key(userId: "usr_1", generation: 3)
        let after = SessionScope.key(userId: "usr_1", generation: 4)
        var read = ScopedRead<Int>()
        let first = read.begin(for: before)
        read.finish(first, with: 1, startedFor: before, current: before)
        let next = read.begin(for: after)
        #expect(read.visible(for: before) == nil)
        let m6 = read.finish(next, with: 5, startedFor: after, current: after)
        #expect(m6)
        #expect(read.visible(for: after) == 5)
    }

    private let boom = APIError(code: "network", message: "offline", status: 0)

    @Test func aFailedFirstReadIsKeptForItsScopeAndClearedByARetryThatSucceeds() {
        var read = ScopedRead<Int>()
        let first = read.begin(for: "usr_1")
        let m7 = read.fail(first, with: boom, startedFor: "usr_1", current: "usr_1")
        #expect(m7)
        #expect(read.visibleFailure(for: "usr_1") == boom && read.visible(for: "usr_1") == nil)
        let retry = read.begin(for: "usr_1")
        let m8 = read.finish(retry, with: 3, startedFor: "usr_1", current: "usr_1")
        #expect(m8)
        #expect(read.visibleFailure(for: "usr_1") == nil && read.visible(for: "usr_1") == 3)
    }

    @Test func aFailureDoesNotHideAnExistingResultAndIsNeverShownBesideIt() {
        var read = ScopedRead<Int>()
        let first = read.begin(for: "usr_1")
        read.finish(first, with: 1, startedFor: "usr_1", current: "usr_1")
        let second = read.begin(for: "usr_1")
        let m9 = read.fail(second, with: boom, startedFor: "usr_1", current: "usr_1")
        #expect(m9)
        #expect(read.visible(for: "usr_1") == 1 && read.visibleFailure(for: "usr_1") == nil)
    }

    @Test func aStaleOrForeignFailureIsDroppedAndNeverShown() {
        var read = ScopedRead<Int>()
        let older = read.begin(for: "usr_1")
        let newer = read.begin(for: "usr_1")
        let m10 = read.fail(older, with: boom, startedFor: "usr_1", current: "usr_1")
        #expect(m10 == false)
        let m11 = read.fail(newer, with: boom, startedFor: "usr_1", current: "usr_2")
        #expect(m11 == false)
        #expect(read.visibleFailure(for: "usr_1") == nil && read.visibleFailure(for: "usr_2") == nil)
    }

    @Test func aProviderSwitchDropsTheOldResultAndTheOldFailure() {
        var read = ScopedRead<Int>()
        let first = read.begin(for: "usr_1")
        read.finish(first, with: 1, startedFor: "usr_1", current: "usr_1")
        let failing = read.begin(for: "usr_1")
        _ = failing
        var other = ScopedRead<Int>()
        let t = other.begin(for: "usr_1")
        other.fail(t, with: boom, startedFor: "usr_1", current: "usr_1")
        _ = other.begin(for: "usr_2")
        #expect(other.visibleFailure(for: "usr_1") == nil && other.visibleFailure(for: "usr_2") == nil)
        _ = read.begin(for: "usr_2")
        #expect(read.visible(for: "usr_1") == nil && read.visible(for: "usr_2") == nil)
    }

    @Test func aFailureFromBeforeAProviderReSignInIsNeverDelivered() {
        let before = SessionScope.key(userId: "usr_1", generation: 3)
        let after = SessionScope.key(userId: "usr_1", generation: 4)
        var read = ScopedRead<Int>()
        let ticket = read.begin(for: before)
        let m12 = read.fail(ticket, with: boom, startedFor: before, current: after)
        #expect(m12 == false)
        #expect(read.visibleFailure(for: after) == nil)
    }
}
