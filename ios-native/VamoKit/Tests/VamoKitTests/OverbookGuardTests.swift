import Testing
@testable import VamoKit

struct OverbookGuardTests {
    @Test func fitsWhenTickedWithinSpots() {
        #expect(OverbookGuard.notice(ticked: 2, spotsLeft: 2) == nil)
        #expect(OverbookGuard.notice(ticked: 1, spotsLeft: 2) == nil)
        #expect(OverbookGuard.notice(ticked: 0, spotsLeft: 0) == nil)
    }

    @Test func oneSpotLeft() {
        #expect(OverbookGuard.notice(ticked: 2, spotsLeft: 1) == "Only 1 spot left, so there isn’t room for everyone you picked.")
    }

    @Test func moreSpotsLeft() {
        #expect(OverbookGuard.notice(ticked: 3, spotsLeft: 2) == "Only 2 spots left, so there isn’t room for everyone you picked.")
    }

    @Test func noneLeft() {
        #expect(OverbookGuard.notice(ticked: 1, spotsLeft: 0) == "It’s full, so there isn’t room for everyone you picked.")
    }

    @Test func alreadySignedUp() {
        #expect(OverbookGuard.alreadySignedUp(name: "Noah") == "Noah is already signed up. Nothing was booked or charged.")
    }
}
