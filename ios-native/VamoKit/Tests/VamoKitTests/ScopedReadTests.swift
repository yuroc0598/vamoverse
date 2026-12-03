import Foundation
import Testing
@testable import VamoKit

struct ScopedReadTests {
    @Test func aReadAppliesOnlyForItsOwnProviderAndTheLatestTicket() {
        var read = ScopedRead<Int>()
        let first = read.begin(for: "usr_1")
        let second = read.begin(for: "usr_1")
        #expect(read.finish(first, with: 1, startedFor: "usr_1", current: "usr_1") == false)
        #expect(read.finish(second, with: 2, startedFor: "usr_1", current: "usr_1"))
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
        #expect(read.finish(ticket, with: 1, startedFor: "usr_1", current: "usr_2") == false)
        #expect(read.finish(ticket, with: 1, startedFor: "usr_1", current: nil) == false)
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
        #expect(read.finish(late, with: 2, startedFor: before, current: after) == false)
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
        #expect(read.finish(next, with: 5, startedFor: after, current: after))
        #expect(read.visible(for: after) == 5)
    }
}
