import Foundation
import Testing
@testable import VamoKit

struct ChatSwipeMenuTests {
    private func thread(kind: String = "offering", unread: Int = 0, swipeLeft: String? = nil, muted: Bool = false) -> MessageThread {
        MessageThread(id: "cnv_1", kind: kind, title: "Sunday Doubles", username: nil, photoUrl: nil, subtitle: nil, providerId: nil, mode: nil, muted: muted, past: false, lastMessageAt: nil, lastMessage: nil, unread: unread, swipeLeft: swipeLeft)
    }

    @Test func theMenuCarriesTheReadToggleAndThenTheServerLeftAction() {
        #expect(ChatList.menuRows(thread(unread: 2, swipeLeft: "mute")) == [.read, .mute])
        #expect(ChatList.menuRows(thread(unread: 0, swipeLeft: "unmute", muted: true)) == [.unread, .unmute])
        #expect(ChatList.menuRows(thread(kind: "direct", unread: 0, swipeLeft: "delete")) == [.unread, .mute, .delete])
        #expect(ChatList.menuRows(thread(kind: "direct", unread: 3, swipeLeft: "delete")) == [.read, .mute, .delete])
    }

    @Test func deleteReachesTheMenuOnlyWhereTheServerOffersIt() {
        #expect(!ChatList.menuRows(thread(unread: 0, swipeLeft: "mute")).contains(.delete))
        #expect(!ChatList.menuRows(thread(kind: "direct", unread: 0, swipeLeft: "mute")).contains(.delete))
        #expect(ChatList.menuRows(thread(unread: 0)) == [.unread, .mute])
        #expect(ChatList.menuRows(thread(kind: "mystery", unread: 3, swipeLeft: "delete")).isEmpty)
    }
}
