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
}
