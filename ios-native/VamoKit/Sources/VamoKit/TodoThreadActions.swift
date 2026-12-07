import Foundation

public enum TodoActionPlan: Sendable, Equatable {
    case open(path: String)
    case confirm(TodoList.Action.Confirm)
    case messageRequest
    case run(command: String, input: JSONValue)
    case unavailable

    public static func plan(_ action: TodoList.Action, confirmed: Bool) -> TodoActionPlan {
        if let path = action.path { return .open(path: path) }
        if let confirm = action.confirm, !confirmed { return .confirm(confirm) }
        guard let command = action.command else { return .unavailable }
        if action.key == "message", command == RequestChatInput.command { return .messageRequest }
        return .run(command: command, input: action.input ?? .object([:]))
    }
}

public enum TodoThreadOutcome {
    public static func stillOpen(_ item: TodoThread.Item, after thread: TodoThread) -> Bool {
        thread.open.contains { $0.id == item.id }
    }

    public static func completionLine(for id: String, in thread: TodoThread) -> String? {
        guard let done = thread.done.first(where: { $0.id == id }), let outcome = done.outcome, !outcome.isEmpty else { return nil }
        return outcome
    }
}
