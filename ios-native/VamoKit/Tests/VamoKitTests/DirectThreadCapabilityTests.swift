import Testing
import Foundation
@testable import VamoKit

struct DirectThreadCapabilityTests {
    private func readThread() -> Conversation.Thread {
        Conversation.Thread(id: "t1", title: "Maya", kind: "direct", coach: false,
                            peer: ChatPeer(label: "Maya", photoUrl: nil, shownAs: .real, profile: nil),
                            canBlock: true, iBlocked: false)
    }

    private func listThread() -> Conversation.Thread {
        Conversation.Thread(id: "t1", title: "Maya", kind: "direct", coach: false,
                            peer: ChatPeer(label: "Maya", photoUrl: nil, shownAs: .real, profile: nil),
                            canBlock: nil, iBlocked: nil)
    }

    @Test func listRefreshKeepsBlock() {
        let read = readThread()
        #expect(DirectChat.actions(read).contains(.block))
        let merged = listThread().keepingCapabilities(of: read)
        #expect(DirectChat.actions(merged).contains(.block))
        #expect(merged.canBlock == true)
        #expect(merged.iBlocked == false)
    }

    @Test func readRefreshKeepsBlock() {
        let read = readThread()
        let merged = read.keepingCapabilities(of: read)
        #expect(DirectChat.actions(merged).contains(.block))
    }

    @Test func mismatchedThreadKeepsNoCapabilities() {
        let other = Conversation.Thread(id: "t2", title: "Sam", kind: "direct")
        let merged = listThread().keepingCapabilities(of: other)
        #expect(!DirectChat.actions(merged).contains(.block))
    }

    @Test func nilKnownKeepsSelf() {
        let merged = listThread().keepingCapabilities(of: nil)
        #expect(!DirectChat.actions(merged).contains(.block))
    }
}
