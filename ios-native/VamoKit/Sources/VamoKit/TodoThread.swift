import Foundation

public struct TodoThread: Decodable, Sendable, Equatable {
    public struct Pinned: Decodable, Sendable, Equatable {
        public let title: String
        public let count: Int
        public let preview: String
        public let at: Date?
    }

    public struct History: Decodable, Sendable, Equatable {
        public let days: Int
        public let limit: Int
    }

    public struct Item: Decodable, Sendable, Equatable, Identifiable {
        public let id: String
        public let kind: String
        public let title: String
        public let context: String
        public let detail: String
        public let at: Date
        public let state: String
        public let outcome: String?
        public let completedAt: Date?
        public let pending: String?
        public let manual: Bool
        public let path: String
        public let actions: [TodoList.Action]

        public var isDone: Bool { state == "done" }
        public var primary: TodoList.Action? { isDone ? nil : actions.first }
        public var secondary: TodoList.Action? { isDone || actions.count < 2 ? nil : actions[1] }
        public var secondLine: String { isDone ? (outcome ?? "") : (pending ?? context) }
        /// A secondary action the server guards with a confirmation closes or declines something, so it reads as destructive (red text), as in r6.
        public var secondaryIsDestructive: Bool { secondary?.confirm != nil }
    }

    public let count: Int
    public let pinned: Pinned
    public let open: [Item]
    public let done: [Item]
    public let history: History
}

public struct TodoItemInput: Encodable, Sendable, Equatable {
    public let itemId: String
    public init(itemId: String) { self.itemId = itemId }
}

extension Call where Input == NoInput, Output == TodoThread { public static var getTodoThread: Self { .init(.getTodoThread) } }
extension Call where Input == TodoItemInput, Output == TodoThread.Item { public static var getTodoItem: Self { .init(.getTodoItem) } }

public enum TodoThreadCopy {
    public static let title = "To do"
    public static let detailsTitle = "To do details"
    public static let open = "Open"
    public static let empty = "You’re all caught up."
    public static let noDone = "No completed items yet."
    public static let unavailable = "This item is unavailable."
    public static let tryAgain = "Try again"
    public static let back = "Back"
    public static let cancel = "Cancel"
    public static let pinned = "Pinned"
    public static let noTasks = "No tasks yet"

    public static func doneToggle(count: Int) -> String { "Done (\(count))" }
}

public enum TodoThreadLayout {
    public static let circleSize: Double = 22

    public static func moment(_ at: Date, now: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let locale = Locale(identifier: "en_US")
        if calendar.isDate(at, inSameDayAs: now) {
            return at.formatted(Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).hour().minute())
        }
        return at.formatted(Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).month(.abbreviated).day())
    }

    public static func item(_ items: [TodoThread.Item], id: String) -> TodoThread.Item? { items.first { $0.id == id } }

    public static func detailTarget(open: [TodoThread.Item], done: [TodoThread.Item], id: String) -> TodoThread.Item? {
        item(open, id: id) ?? item(done, id: id)
    }

    public static func doneAfter(open: [TodoThread.Item], done: [TodoThread.Item], answered id: String) -> Bool {
        item(open, id: id) == nil && item(done, id: id) != nil
    }
}
