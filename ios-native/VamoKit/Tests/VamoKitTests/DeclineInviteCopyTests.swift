import Testing
@testable import VamoKit

struct DeclineInviteCopyTests {
    @Test func titles() {
        #expect(DeclineInviteCopy.title(playerName: "Leo Kim", days: 2) == "Decline Leo's invite for both days?")
        #expect(DeclineInviteCopy.title(playerName: "Leo Kim", days: 3) == "Decline Leo's invite for all 3 days?")
        #expect(DeclineInviteCopy.title(playerName: "Leo Kim", days: 1) == "Decline Leo's invite?")
    }

    @Test func middleAndBottom() {
        #expect(DeclineInviteCopy.middle(eventTitle: "Junior Camp", labels: ["Dec 28", "Dec 30"], time: "9 AM–noon") == "Junior Camp · Dec 28 and Dec 30 · 9 AM–noon")
        #expect(DeclineInviteCopy.middle(eventTitle: "Junior Camp", labels: ["Wed, Dec 30"], time: "9 AM–noon") == "Junior Camp · Wed, Dec 30 · 9 AM–noon")
        #expect(DeclineInviteCopy.bottom(hostFirst: "Alex", days: 2, spotsLine: "Both spots will be released.") == "Alex is told. Both spots will be released. Nothing is charged.")
        #expect(DeclineInviteCopy.bottom(hostFirst: "Alex", days: 1, spotsLine: "The spot will be released.") == "Alex is told, and someone else can have the spot. Nothing is charged.")
    }

    @Test func changedBox() {
        #expect(DeclineInviteCopy.changed(removed: ["Dec 28"], now: ["Dec 30"], price: "$85") == "Dec 28 was cancelled. The invite is now for Dec 30, $85. Nothing was declined.")
        #expect(DeclineInviteCopy.changed(removed: ["Dec 28"], now: ["Dec 30"], price: nil) == "Dec 28 was cancelled. The invite is now for Dec 30. Nothing was declined.")
    }
}
