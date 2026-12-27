import Foundation

public struct BroadcastChatAsk: Sendable, Equatable {
    public enum Action: Sendable, Equatable { case edit, delete }

    public let action: Action
    public let messageId: String
    public let detail: BroadcastDetail

    public init(action: Action, messageId: String, detail: BroadcastDetail) {
        self.action = action; self.messageId = messageId; self.detail = detail
    }
}

public enum BroadcastChat {
    public static func isCopy(_ message: ChatMessage, in thread: Conversation.Thread) -> Bool {
        message.mine && message.broadcast != nil && DirectChat.isOneToOne(thread)
    }

    private static func delivered(_ detail: BroadcastDetail) -> [BroadcastDelivery] {
        detail.deliveries.filter { $0.state == "sent" }
    }

    private static func holding(_ detail: BroadcastDetail) -> [BroadcastDelivery] {
        delivered(detail).filter { !detail.deleted || !$0.current }
    }

    private static func reached(_ detail: BroadcastDetail) -> [BroadcastDelivery] {
        holding(detail).filter { $0.reachable != false }
    }

    private static func stuck(_ detail: BroadcastDetail) -> [BroadcastDelivery] {
        holding(detail).filter { $0.reachable == false }
    }

    private static func late(_ detail: BroadcastDetail) -> [BroadcastDelivery] {
        reached(detail).filter { !$0.current }
    }

    private static func names(_ people: [BroadcastDelivery]) -> String {
        Broadcasts.joinNames(people.map { Broadcasts.firstName($0.name) })
    }

    private static func count(_ people: [BroadcastDelivery], of detail: BroadcastDetail) -> String {
        let total = delivered(detail).count
        if people.count == 1 { return names(people) }
        return people.count == total ? "all \(total) people" : "\(people.count) of \(total) people"
    }

    private static func cannot(_ people: [BroadcastDelivery], one: String, more: String) -> String? {
        if people.isEmpty { return nil }
        return "You can’t write to \(names(people)) any more, so \(people.count == 1 ? "that chat keeps \(one)" : "those chats keep \(more)")."
    }

    public static func asksBeforeEdit(_ detail: BroadcastDetail) -> Bool { delivered(detail).count > 1 }

    public static func editTitle(_ detail: BroadcastDetail) -> String { "Edit for \(count(reached(detail), of: detail))?" }

    public static func editMessage(_ detail: BroadcastDetail, word: String) -> String {
        let behind = late(detail)
        let now = behind.isEmpty ? nil : "The text is now “\(detail.body)”. \(names(behind)) \(behind.count == 1 ? "has an earlier one" : "have earlier ones")."
        return [BroadcastsCopy.sentFrom(word), now, cannot(stuck(detail), one: "the text it has", more: "the text they have")].compactMap { $0 }.joined(separator: " ")
    }

    public static func deleteMessage(_ detail: BroadcastDetail) -> String {
        let total = delivered(detail).count
        let first = detail.deleted
            ? "You deleted it for \(total - holding(detail).count) of \(total) \(total == 1 ? "person" : "people"). This deletes it for \(names(reached(detail))), too."
            : "It’s deleted for \(count(reached(detail), of: detail))."
        return [first, cannot(stuck(detail), one: "it", more: "it")].compactMap { $0 }.joined(separator: " ")
    }

    public static func changes(_ text: String, _ detail: BroadcastDetail) -> Bool {
        text != detail.body.trimmingCharacters(in: .whitespacesAndNewlines) || !late(detail).isEmpty
    }

    public static func savedLine(_ result: BroadcastChanged, _ detail: BroadcastDetail) -> String? {
        if result.changed == 0 { return cannot(stuck(detail), one: "the text it has", more: "the text they have") }
        let updated = result.deliveries.filter(\.updated)
        return Broadcasts.changedLine(changed: result.changed, total: result.total, singleName: updated.count == 1 ? updated.first?.name : nil)
    }
}
