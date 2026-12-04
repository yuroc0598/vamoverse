import Foundation

public struct TodoList: Decodable, Sendable, Equatable {
    public struct Card: Decodable, Sendable, Equatable, Identifiable {
        public let id: String
        public let kind: String
        public let text: String
        public let detail: String?
        public let badge: Bool
        public let path: String
        public let actions: [Action]
    }
    public struct Action: Decodable, Sendable, Equatable {
        public struct Confirm: Decodable, Sendable, Equatable {
            public let text: String
            public let confirmLabel: String
        }
        public let key: String
        public let label: String
        public let style: String
        public let command: String?
        public let input: JSONValue?
        public let path: String?
        public let confirm: Confirm?
    }
    public let badge: Int
    public let cards: [Card]
}

public struct MePage: Decodable, Sendable, Equatable {
    public struct Group: Decodable, Sendable, Equatable, Identifiable {
        public let key: String
        public let title: String
        public let heading: String?
        public let rows: [Row]
        public var id: String { key }
    }
    public struct Row: Decodable, Sendable, Equatable, Identifiable {
        public struct Share: Decodable, Sendable, Equatable {
            public let url: String
            public let text: String
        }
        public let key: String
        public let title: String
        public let detail: String?
        public let path: String?
        public let action: String?
        public let share: Share?
        public let photoUrl: String?
        public let username: String?
        public var id: String { key }
    }
    public let groups: [Group]
}

extension Command where Input == NoInput, Output == TodoList { public static var todoList: Self { .init("todo.list") } }
extension Command where Input == NoInput, Output == MePage { public static var meGet: Self { .init("me.get") } }
