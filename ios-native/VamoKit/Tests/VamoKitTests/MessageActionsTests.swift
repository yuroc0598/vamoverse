import Foundation
import Testing
@testable import VamoKit

struct MessageActionsTests {
    private func message(mine: Bool = false, can: MessageCan? = nil, deleted: Bool = false,
                         reactions: [MessageReaction] = [], editedAt: Date? = nil) -> ChatMessage {
        ChatMessage(id: "m1", senderName: "Maya Chen", body: "See you at 4!", createdAt: Date(timeIntervalSince1970: 0),
                    mine: mine, kind: "text", editedAt: editedAt, deleted: deleted, reactions: reactions, can: can)
    }

    @Test func messageDecodesTheActionFields() throws {
        let data = try #require(#"{"id":"m1","senderName":"Maya Chen","body":"Hi","createdAt":"2026-12-01T00:25:00.000Z","mine":false,"kind":"text","quote":{"id":"m0","name":"Alex Rivera","oneLine":"Ready?","deleted":false},"editedAt":"2026-12-01T01:00:00.000Z","deleted":false,"reactions":[{"emoji":"❤️","count":2,"mine":true}],"can":{"quote":true,"react":true,"edit":false,"delete":false,"pin":false,"report":true},"parentOf":[{"playerId":"p1","name":"Max"}],"broadcastId":"bc_1","broadcastCurrent":true}"#.data(using: .utf8))
        let loaded = try FixtureTests.decode(data, as: ChatMessage.self)
        #expect(loaded.quote == MessageQuote(id: "m0", name: "Alex Rivera", oneLine: "Ready?", deleted: false))
        #expect(loaded.editedAt != nil && !loaded.deleted)
        #expect(loaded.reactions == [MessageReaction(emoji: "❤️", count: 2, mine: true)])
        #expect(loaded.can == MessageCan(quote: true, react: true, report: true))
        #expect(loaded.parentOf == [MessageParent(playerId: "p1", name: "Max")])
        #expect(loaded.broadcastId == "bc_1" && loaded.broadcastCurrent == true)
    }

    @Test func messageDecodesWithoutActionFields() throws {
        let data = try #require(#"{"id":"m1","senderName":"Maya Chen","body":"Hi","createdAt":"2026-12-01T00:25:00.000Z","mine":false,"kind":"text"}"#.data(using: .utf8))
        let loaded = try FixtureTests.decode(data, as: ChatMessage.self)
        #expect(loaded.quote == nil && loaded.editedAt == nil && !loaded.deleted)
        #expect(loaded.reactions == [] && loaded.can == nil && loaded.parentOf == nil)
    }

    @Test func cardSetsFollowTheApprovedTable() {
        #expect(MessageActions.cards(message(can: MessageCan(quote: true, react: true, report: true)), pinned: false) == [.quote, .copy, .report])
        #expect(MessageActions.cards(message(mine: true, can: MessageCan(quote: true, react: true, edit: true, delete: true)), pinned: false) == [.quote, .copy, .edit, .delete])
        #expect(MessageActions.cards(message(can: MessageCan(quote: true, react: true, pin: true, report: true)), pinned: false).contains(.pin))
        #expect(MessageActions.cards(message(can: MessageCan(quote: true, react: true, pin: true, report: true)), pinned: true).contains(.unpin))
        #expect(MessageActions.cards(message(can: MessageCan(react: true, report: true)), pinned: false) == [.copy, .report])
        #expect(MessageActions.cards(message(can: nil), pinned: false) == [])
        #expect(MessageActions.cards(message(mine: true, can: MessageCan(quote: true, react: true, edit: true, delete: true), deleted: true), pinned: false) == [])
        #expect(MessageActions.cards(message(mine: true, can: MessageCan()), pinned: false) == [.copy])
        #expect(MessageActions.cards(message(mine: false, can: MessageCan()), pinned: false) == [.copy, .report])
    }

    @Test func badgeShowsTheTopReactionWithACountFromTwo() {
        #expect(MessageActions.badge([]) == nil)
        #expect(MessageActions.badge([MessageReaction(emoji: "❤️", count: 1, mine: true)]) == "❤️")
        #expect(MessageActions.badge([MessageReaction(emoji: "❤️", count: 2, mine: true)]) == "❤️ 2")
    }

    @Test func toggleDetectsTapAgainOnMine() {
        let mine = message(reactions: [MessageReaction(emoji: "❤️", count: 2, mine: true)])
        #expect(MessageActions.toggle(mine, emoji: "❤️"))
        #expect(!MessageActions.toggle(mine, emoji: "👍"))
        #expect(!MessageActions.toggle(message(), emoji: "❤️"))
    }

    @Test func quoteLineAndFirstLine() {
        #expect(MessageActions.quoteLine(MessageQuote(id: "m0", name: "Alex", oneLine: "Ready?")) == "Ready?")
        #expect(MessageActions.quoteLine(MessageQuote(id: "m0", name: "Alex", oneLine: "x", deleted: true)) == "Message deleted")
        #expect(MessageActions.firstLine("Hello\nsecond") == "Hello")
    }

    @Test func deleteCopyMatchesTheApprovedWords() {
        #expect(MessageActions.deleteTitle(group: false, peerFirstName: "Maya") == ("Delete this message?", "It\u{2019}s deleted for you and Maya."))
        #expect(MessageActions.deleteTitle(group: true, peerFirstName: nil) == ("Delete this message?", "It\u{2019}s deleted for everyone in this chat."))
    }

    @Test func actionOperationsHitTheContractPaths() {
        #expect(Operation.editMessage.path == "/v1/threads/{threadId}/messages/{messageId}" && Operation.editMessage.idempotent)
        #expect(Operation.deleteMessage.path == "/v1/threads/{threadId}/messages/{messageId}" && Operation.deleteMessage.idempotent)
        #expect(Operation.putReaction.path == "/v1/threads/{threadId}/messages/{messageId}/reaction")
        #expect(Operation.deleteReaction.path == "/v1/threads/{threadId}/messages/{messageId}/reaction")
    }

    @Test func broadcastDecodesNestedAndSuffixesOnlyTheSendersCopy() throws {
        let data = try #require(#"{"id":"m1","senderName":"Alex Rivera","body":"Hi","createdAt":"2026-12-01T00:25:00.000Z","mine":true,"kind":"text","broadcast":{"id":"bc_1","deleted":false}}"#.data(using: .utf8))
        let loaded = try FixtureTests.decode(data, as: ChatMessage.self)
        #expect(loaded.broadcast == MessageBroadcast(id: "bc_1", deleted: false))
        #expect(BroadcastLine.suffix(message: loaded, hitter: false) == " · All students")
        #expect(BroadcastLine.suffix(message: loaded, hitter: true) == " · All players")
        #expect(BroadcastLine.suffix(message: message(), hitter: false) == nil)
    }
}
