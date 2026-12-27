import Foundation
import Testing
@testable import VamoKit

struct BroadcastsTests {
    private func person(_ id: String, _ name: String, active: Bool = true, connected: Bool = true, kids: [String] = []) -> BroadcastRecipient {
        BroadcastRecipient(userId: id, name: name, connected: connected,
                           children: kids.enumerated().map { BroadcastChild(playerId: "p\($0.offset)", name: $0.element) },
                           active: active)
    }

    @Test func theBarNamesOnePersonAndCountsMore() {
        let dave = person("d", "Dave Kim")
        #expect(Broadcasts.bar(selected: [dave], max: 21, word: "students") == "Message to Dave")
        let twenty = (1...20).map { person("u\($0)", "Student \($0)") }
        #expect(Broadcasts.bar(selected: twenty, max: 20, word: "students") == "Broadcast to all 20 students")
        #expect(Broadcasts.bar(selected: Array(twenty.prefix(19)), max: 20, word: "players") == "Broadcast to 19 of 20 players")
    }

    @Test func theSentLinesCountFailures() {
        #expect(Broadcasts.sentLine(sent: 21, failed: 0) == "sent to 21")
        #expect(Broadcasts.sentLine(sent: 19, failed: 2) == "sent to 19 of 21")
        #expect(Broadcasts.notSentLine([]) == nil)
        #expect(Broadcasts.notSentLine(["Ana Silva", "Raj Mehta"]) == "Not sent: Ana Silva and Raj Mehta")
        #expect(Broadcasts.notSentLine(["Ana Silva", "Raj Mehta", "Ken Ito"]) == "Not sent: Ana Silva, Raj Mehta and Ken Ito")
    }

    @Test func theChangedLineNamesOnePerson() {
        #expect(Broadcasts.changedLine(changed: 1, total: 21, singleName: "Dave Kim") == "Changed for Dave.")
        #expect(Broadcasts.changedLine(changed: 21, total: 21, singleName: nil) == "Changed for all 21 people.")
        #expect(Broadcasts.changedLine(changed: 20, total: 21, singleName: nil) == "Changed for 20 of 21 people.")
        #expect(Broadcasts.changedLine(changed: 1, total: 1, singleName: "Dave Kim") == "Changed for Dave.")
    }

    @Test func theSendSetsTakeActiveOffAndAddFormer() {
        let audience = [person("a", "Ana Silva"), person("b", "Ben Roy", active: false), person("c", "Cy Lee")]
        let sets = Broadcasts.sendSets(selected: ["b", "c"], recipients: audience)
        #expect(sets.excludedUserIds == ["a"])
        #expect(sets.includedUserIds == ["b"])
    }

    @Test func theGroupCopyBlocksUnconnectedPeople() {
        let open = Broadcasts.groupSendCopy(outFirstNames: [], total: 20)
        #expect(open == ("Everyone sees the replies.", true))
        let partial = Broadcasts.groupSendCopy(outFirstNames: ["Dave"], total: 20)
        #expect(partial.possible && partial.sub == "Everyone sees the replies. Not possible for Dave: you aren’t connected.")
        let shut = Broadcasts.groupSendCopy(outFirstNames: ["Dave", "Ana"], total: 2)
        #expect(!shut.possible && shut.sub == "A group isn’t possible: you’re not connected with either of them.")
    }

    @Test func theRowPreviewShowsTheLatestLine() {
        #expect(Broadcasts.rowPreview(last: nil, total: 21, word: "students") == "Broadcast to all 21 students")
        let now = Date()
        let last = BroadcastItem(id: "b", body: "See you Sunday", mode: "private", createdAt: now, sent: 21)
        #expect(Broadcasts.rowPreview(last: last, total: 21, word: "students") == "You: See you Sunday")
        let gone = BroadcastItem(id: "b", body: "See you Sunday", mode: "private", createdAt: now, deleted: true, sent: 21)
        #expect(Broadcasts.rowPreview(last: gone, total: 21, word: "students") == "Message deleted")
    }

    @Test func theTitlesFollowCoachOrPaidHitter() {
        #expect(Broadcasts.title(players: false) == "All students")
        #expect(Broadcasts.title(players: true) == "All players")
        #expect(Broadcasts.word(players: false) == "students")
        #expect(Broadcasts.word(players: true) == "players")
        #expect(Broadcasts.childrenLine([]) == nil)
        #expect(Broadcasts.childrenLine([BroadcastChild(playerId: "p", name: "Max"), BroadcastChild(playerId: "q", name: "Leo")]) == "Max and Leo")
    }

    @Test func thePinShowsOnlyWithAnAudience() {
        #expect(Broadcasts.pin(audience: nil, last: nil, players: false) == nil)
        #expect(Broadcasts.pin(audience: BroadcastAudience(total: 0, recipients: []), last: nil, players: false) == nil)
        let audience = BroadcastAudience(total: 21, recipients: [])
        let pin = Broadcasts.pin(audience: audience, last: nil, players: false)
        #expect(pin == AllStudentsPin(total: 21, players: false))
        #expect(Broadcasts.pinPreview(pin!) == "Broadcast to all 21 students")
        let now = Date()
        let last = BroadcastItem(id: "b", body: "See you Sunday", mode: "private", createdAt: now, sent: 21)
        let pinLast = Broadcasts.pin(audience: audience, last: last, players: true)!
        #expect(Broadcasts.pinPreview(pinLast) == "You: See you Sunday")
        #expect(Broadcasts.title(players: pinLast.players) == "All players")
        let gone = BroadcastItem(id: "b", body: "x", mode: "private", createdAt: now, deleted: true, sent: 21)
        #expect(Broadcasts.pinPreview(Broadcasts.pin(audience: audience, last: gone, players: false)!) == "Message deleted")
    }

    @Test func theDeleteMessagesNameOnePerson() {
        #expect(BroadcastsCopy.deleteMessage(count: 1, name: "Dave Kim") == "It’s deleted for Dave Kim.")
        #expect(BroadcastsCopy.deleteMessage(count: 21, name: "Dave Kim") == "It’s deleted for all 21 people.")
        #expect(BroadcastsCopy.editTitle(count: 1, name: "Dave Kim") == "Edit for Dave Kim?")
        #expect(BroadcastsCopy.editTitle(count: 21, name: "Dave Kim") == "Edit for all 21 people?")
    }

    @Test func theGroupSplitKeepsOnlyConnectedTicked() {
        let to = [person("a", "Ana Silva"), person("b", "Ben Roy"), person("m", "Maya Chen", connected: false)]
        let split = Broadcasts.groupSplit(to)
        #expect(split.connected.map(\.userId) == ["a", "b"] && split.out.map(\.userId) == ["m"])
        #expect(Broadcasts.groupIntro(outNames: split.out.map(\.name)) == "Everyone sees the replies. Not in it: Maya Chen, because you’re not connected.")
        let all = Broadcasts.groupSplit([person("a", "Ana Silva"), person("b", "Ben Roy")])
        #expect(all.out.isEmpty)
        #expect(Broadcasts.groupIntro(outNames: []) == "Everyone sees the replies.")
        let off = Broadcasts.sendSets(selected: ["a"], recipients: to)
        #expect(off.excludedUserIds.sorted() == ["b", "m"] && off.includedUserIds.isEmpty)
        let one = Broadcasts.sendSets(selected: ["a"], recipients: [person("a", "Ana Silva")])
        #expect(one.excludedUserIds.isEmpty && one.includedUserIds.isEmpty)
    }

    private func item(sent: Int = 21, failed: Int = 0, edited: Bool = false, deleted: Bool = false, late: Int? = nil) -> BroadcastItem {
        BroadcastItem(id: "b1", body: "Hi", mode: "private", createdAt: Date(timeIntervalSince1970: 0),
                      editedAt: edited ? Date(timeIntervalSince1970: 60) : nil, deleted: deleted, sent: sent, failed: failed, late: late)
    }

    private func delivery(_ id: String, _ name: String, state: String = "sent", current: Bool = true, reachable: Bool? = nil) -> BroadcastDelivery {
        BroadcastDelivery(userId: id, name: name, state: state, current: current, reachable: reachable)
    }

    @Test func theLateLineNamesWhoMissedAChange() {
        #expect(Broadcasts.lateLine(item: item(edited: true, late: 1)) == "edited for 20 of 21")
        #expect(Broadcasts.lateLine(item: item(deleted: true, late: 1)) == "deleted for 20 of 21")
        #expect(Broadcasts.lateLine(item: item(edited: true)) == nil)
        #expect(Broadcasts.lateLine(item: item(late: 1)) == nil)
        #expect(Broadcasts.lateLine(item: item(edited: true, late: 0)) == nil)
    }

    @Test func theDeliverySubtitleSeparatesStaleFromUndeleted() {
        #expect(Broadcasts.deliverySubtitle(current: false, deleted: true, state: "sent") == "Not deleted")
        #expect(Broadcasts.deliverySubtitle(current: false, deleted: false, state: "sent") == "Earlier text")
        #expect(Broadcasts.deliverySubtitle(current: true, deleted: true, state: "sent") == nil)
    }

    @Test func theChangedLineUsesFirstNames() {
        #expect(Broadcasts.changedLine(changed: 1, total: 21, singleName: "Maya Chen") == "Changed for Maya.")
    }

    @Test func theDeleteAskLineCountsStaleAndUnreached() {
        var deliveries = (1...20).map { delivery("u\($0)", "Student \($0)") } + [delivery("m", "Maya Chen", current: false)]
        #expect(Broadcasts.deleteAskLine(item: item(deleted: true), deliveries: deliveries) == "You deleted it for 20 of 21 people. This deletes it for Maya, too.")
        deliveries = (1...20).map { delivery("u\($0)", "Student \($0)") } + [delivery("m", "Maya Chen", reachable: false)]
        #expect(Broadcasts.deleteAskLine(item: item(), deliveries: deliveries) == "It’s deleted for 20 of 21 people. You can’t write to Maya any more, so that chat keeps it.")
        #expect(Broadcasts.deleteAskLine(item: item(), deliveries: Array(deliveries.prefix(20))) == "It’s deleted for all 20 people.")
    }
}
