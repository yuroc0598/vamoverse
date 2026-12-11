import Testing
@testable import VamoKit

struct OptimisticToggleTests {
    @Test func onOffOnKeepsState() {
        var flip = OptimisticToggle(shown: false)
        #expect(flip.begin(want: true) == true)
        #expect(flip.shown == true)
        #expect(flip.busy == true)
        flip.resolve(ok: true, want: true)
        #expect(flip.shown == true)
        #expect(flip.begin(want: false) == true)
        flip.resolve(ok: true, want: false)
        #expect(flip.shown == false)
        #expect(flip.busy == false)
    }

    @Test func failureReverts() {
        var flip = OptimisticToggle(shown: false)
        #expect(flip.begin(want: true) == true)
        flip.resolve(ok: false, want: true)
        #expect(flip.shown == false)
        #expect(flip.busy == false)
    }

    @Test func busyBlocksSecondBegin() {
        var flip = OptimisticToggle(shown: false)
        #expect(flip.begin(want: true) == true)
        #expect(flip.begin(want: false) == false)
        #expect(flip.shown == true)
    }

    @Test func reseedFollowsServerWhenIdle() {
        var flip = OptimisticToggle(shown: false)
        flip.reseed(true)
        #expect(flip.shown == true)
        #expect(flip.begin(want: false) == true)
        flip.reseed(true)
        #expect(flip.shown == false)
    }
}
