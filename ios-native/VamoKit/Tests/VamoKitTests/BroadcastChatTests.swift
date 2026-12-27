import Foundation
import Testing
@testable import VamoKit

struct BroadcastChatTests {
    private func detail(_ body: String = "Dry plan", deleted: Bool = false, late: [String] = [], stuck: [String] = [], failed: [String] = [], people: [String] = ["Maya Chen", "Dave Kim", "Ana Silva"]) -> BroadcastDetail {
        BroadcastDetail(id: "bc_1", body: body, mode: "private", createdAt: Date(timeIntervalSince1970: 0), deleted: deleted, deliveries: people.map {
            BroadcastDelivery(threadId: "thr_\($0)", messageId: "msg_\($0)", userId: "usr_\($0)", name: $0, state: failed.contains($0) ? "failed" : "sent", current: !late.contains($0), reachable: failed.contains($0) ? false : !stuck.contains($0))
        })
    }

    private func message(broadcast: String?, can: String = #"{"quote":true,"react":true,"edit":true,"delete":true,"pin":false,"report":false}"#) throws -> ChatMessage {
        let mark = broadcast.map { ",\"broadcast\":\($0)" } ?? ""
        let text = "{\"id\":\"m1\",\"senderName\":\"Alex Rivera\",\"body\":\"Rain plan\",\"createdAt\":\"2026-12-01T00:25:00.000Z\",\"mine\":true,\"kind\":\"text\",\"can\":\(can)\(mark)}"
        return try FixtureTests.decode(try #require(text.data(using: .utf8)), as: ChatMessage.self)
    }

    @Test func aMessageFromAllStudentsAsksForHowManyPeopleFirst() {
        #expect(BroadcastChat.asksBeforeEdit(detail()))
        #expect(BroadcastChat.editTitle(detail()) == "Edit for all 3 people?")
        #expect(BroadcastChat.editMessage(detail(), word: "All students") == "You sent it from All students.")
        #expect(BroadcastChat.deleteMessage(detail()) == "It’s deleted for all 3 people.")
        #expect(!BroadcastChat.asksBeforeEdit(detail(people: ["Maya Chen"])))
        #expect(BroadcastChat.deleteMessage(detail(people: ["Maya Chen"])) == "It’s deleted for Maya.")
    }

    @Test func whoCannotBeReachedIsNamedAndNotCounted() {
        let one = detail(stuck: ["Maya Chen"])
        #expect(BroadcastChat.editTitle(one) == "Edit for 2 of 3 people?")
        #expect(BroadcastChat.editMessage(one, word: "All players") == "You sent it from All players. You can’t write to Maya any more, so that chat keeps the text it has.")
        #expect(BroadcastChat.deleteMessage(one) == "It’s deleted for 2 of 3 people. You can’t write to Maya any more, so that chat keeps it.")
        let two = detail(stuck: ["Maya Chen", "Dave Kim"])
        #expect(BroadcastChat.editTitle(two) == "Edit for Ana?")
        #expect(BroadcastChat.editMessage(two, word: "All students") == "You sent it from All students. You can’t write to Maya and Dave any more, so those chats keep the text they have.")
        #expect(BroadcastChat.deleteMessage(two) == "It’s deleted for Ana. You can’t write to Maya and Dave any more, so those chats keep it.")
    }

    @Test func whoHasAnEarlierTextIsNamedAndTheTextOfNowIsShown() {
        #expect(BroadcastChat.editMessage(detail(late: ["Maya Chen"]), word: "All students") == "You sent it from All students. The text is now “Dry plan”. Maya has an earlier one.")
        #expect(BroadcastChat.editMessage(detail(late: ["Maya Chen", "Dave Kim"]), word: "All students") == "You sent it from All students. The text is now “Dry plan”. Maya and Dave have earlier ones.")
        #expect(BroadcastChat.editMessage(detail(late: ["Maya Chen"], stuck: ["Maya Chen"]), word: "All students") == "You sent it from All students. You can’t write to Maya any more, so that chat keeps the text it has.")
    }

    @Test func aDeletedOneIsDeletedWhereItStillIs() {
        #expect(BroadcastChat.deleteMessage(detail(deleted: true, late: ["Maya Chen"])) == "You deleted it for 2 of 3 people. This deletes it for Maya, too.")
        #expect(BroadcastChat.deleteMessage(detail(deleted: true, late: ["Maya Chen", "Dave Kim"], stuck: ["Dave Kim"])) == "You deleted it for 1 of 3 people. This deletes it for Maya, too. You can’t write to Dave any more, so that chat keeps it.")
    }

    @Test func aFailedDeliveryIsNotCounted() {
        #expect(BroadcastChat.editTitle(detail(failed: ["Ana Silva"])) == "Edit for all 2 people?")
        #expect(BroadcastChat.deleteMessage(detail(failed: ["Ana Silva"])) == "It’s deleted for all 2 people.")
    }

    @Test func saveSendsTheTextOfNowWithoutTypingWhenSomebodyHasAnEarlierOne() {
        #expect(BroadcastChat.changes("Dry plan", detail(late: ["Maya Chen"])))
        #expect(!BroadcastChat.changes("Dry plan", detail()))
        #expect(!BroadcastChat.changes("Dry plan", detail(late: ["Maya Chen"], stuck: ["Maya Chen"])))
        #expect(BroadcastChat.changes("New plan", detail()))
    }

    @Test func theNoticeCountsOnlyWhoWasChanged() {
        func result(_ changed: Int, _ updated: [String]) -> BroadcastChanged {
            BroadcastChanged(broadcastId: "bc_1", changed: changed, total: 3, deliveries: ["Maya Chen", "Dave Kim", "Ana Silva"].map { BroadcastChangedDelivery(userId: $0, name: $0, updated: updated.contains($0), current: true) })
        }
        #expect(BroadcastChat.savedLine(result(3, ["Maya Chen", "Dave Kim", "Ana Silva"]), detail()) == "Changed for all 3 people.")
        #expect(BroadcastChat.savedLine(result(2, ["Dave Kim", "Ana Silva"]), detail(stuck: ["Maya Chen"])) == "Changed for 2 of 3 people.")
        #expect(BroadcastChat.savedLine(result(1, ["Maya Chen"]), detail(late: ["Maya Chen"]))?.hasPrefix("Changed for Maya") == true)
        #expect(BroadcastChat.savedLine(result(0, []), detail(stuck: ["Maya Chen"])) == "You can’t write to Maya any more, so that chat keeps the text it has.")
        #expect(BroadcastChat.savedLine(result(0, []), detail()) == nil)
    }

    @Test func theChatSaysWhenItHasAnotherText() throws {
        #expect(BroadcastLine.suffix(message: try message(broadcast: #"{"id":"bc_1","deleted":false,"current":true}"#), hitter: false) == " · All students")
        #expect(BroadcastLine.suffix(message: try message(broadcast: #"{"id":"bc_1","deleted":false}"#), hitter: false) == " · All students")
        #expect(BroadcastLine.suffix(message: try message(broadcast: #"{"id":"bc_1","deleted":false,"current":false}"#), hitter: false) == " · All students · Earlier text")
        #expect(BroadcastLine.suffix(message: try message(broadcast: #"{"id":"bc_1","deleted":true,"current":false}"#), hitter: true) == " · All players · Deleted for the others")
    }

    @Test func aDeletedOneHasNoEditAndAGroupKeepsItsOwnWay() throws {
        let over = try message(broadcast: #"{"id":"bc_1","deleted":true,"current":false}"#)
        #expect(!MessageActions.cards(over, pinned: false).contains(.edit) && MessageActions.cards(over, pinned: false).contains(.delete))
        let live = try message(broadcast: #"{"id":"bc_1","deleted":false,"current":true}"#)
        #expect(MessageActions.cards(live, pinned: false).contains(.edit))
        #expect(BroadcastChat.isCopy(live, in: Conversation.Thread(id: "thr_1", title: "Maya Chen", kind: "direct")))
        #expect(!BroadcastChat.isCopy(live, in: Conversation.Thread(id: "thr_2", title: "Camp group", kind: "group")))
        #expect(!BroadcastChat.isCopy(try message(broadcast: nil), in: Conversation.Thread(id: "thr_1", title: "Maya Chen", kind: "direct")))
    }

    @Test func theDeliveryKnowsWhetherItCanBeReached() throws {
        let told = try FixtureTests.decode(try #require(#"{"userId":"u","name":"Maya Chen","state":"sent","current":false,"reachable":false}"#.data(using: .utf8)), as: BroadcastDelivery.self)
        #expect(told.reachable == false && !told.current)
        let old = try FixtureTests.decode(try #require(#"{"userId":"u","name":"Maya Chen","state":"sent"}"#.data(using: .utf8)), as: BroadcastDelivery.self)
        #expect(old.reachable == nil && old.current)
    }
}
