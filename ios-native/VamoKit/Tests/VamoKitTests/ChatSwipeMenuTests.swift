import Foundation
import Testing
@testable import VamoKit

struct ChatSwipeMenuTests {
    private func thread(kind: String = "offering", unread: Int = 0, swipeLeft: String? = nil) -> MessageThread {
        MessageThread(id: "cnv_1", kind: kind, title: "Sunday Doubles", username: nil, photoUrl: nil, subtitle: nil, providerId: nil, mode: nil, muted: false, past: false, lastMessageAt: nil, lastMessage: nil, unread: unread, swipeLeft: swipeLeft)
    }

    @Test func theMenuCarriesTheReadToggleAndThenTheServerLeftAction() {
        #expect(ChatList.menuRows(thread(unread: 2, swipeLeft: "mute")) == [.read, .mute])
        #expect(ChatList.menuRows(thread(unread: 0, swipeLeft: "unmute")) == [.unread, .unmute])
        #expect(ChatList.menuRows(thread(kind: "direct", unread: 0, swipeLeft: "delete")) == [.unread, .delete])
        #expect(ChatList.menuRows(thread(kind: "direct", unread: 3, swipeLeft: "delete")) == [.read, .delete])
    }

    @Test func deleteReachesTheMenuOnlyWhereTheServerOffersIt() {
        #expect(!ChatList.menuRows(thread(unread: 0, swipeLeft: "mute")).contains(.delete))
        #expect(!ChatList.menuRows(thread(kind: "direct", unread: 0, swipeLeft: "mute")).contains(.delete))
        #expect(ChatList.menuRows(thread(unread: 0)) == [.unread])
        #expect(ChatList.menuRows(thread(kind: "mystery", unread: 3, swipeLeft: "delete")).isEmpty)
    }
}
