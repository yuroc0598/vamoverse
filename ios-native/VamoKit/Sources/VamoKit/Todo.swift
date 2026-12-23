import Foundation

public struct TodoList: Decodable, Sendable, Equatable {
    public struct Person: Decodable, Sendable, Equatable {
        public let name: String
        public let photoUrl: String?

        public init(name: String, photoUrl: String?) {
            self.name = name
            self.photoUrl = photoUrl
        }
    }
    public struct Card: Decodable, Sendable, Equatable, Identifiable {
        public let id: String
        public let kind: String
        public let text: String
        public let detail: String?
        public let badge: Bool
        public let path: String
        public let actions: [Action]
        public let person: Person?

        private enum Keys: String, CodingKey { case id, kind, text, detail, badge, path, actions, person }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            id = try c.decode(String.self, forKey: .id)
            kind = try c.decode(String.self, forKey: .kind)
            text = try c.decode(String.self, forKey: .text)
            detail = try c.decodeIfPresent(String.self, forKey: .detail)
            badge = try c.decode(Bool.self, forKey: .badge)
            path = try c.decode(String.self, forKey: .path)
            actions = try c.decode([Action].self, forKey: .actions)
            person = (try? c.decodeIfPresent(Person.self, forKey: .person)) ?? nil
        }

        public init(id: String, kind: String, text: String, detail: String?, badge: Bool, path: String, actions: [Action], person: Person? = nil) {
            self.id = id
            self.kind = kind
            self.text = text
            self.detail = detail
            self.badge = badge
            self.path = path
            self.actions = actions
            self.person = person
        }
    }
    public struct ActionRequest: Decodable, Sendable, Equatable {
        public let method: String
        public let path: String
        public let body: JSONValue?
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
        public let request: ActionRequest?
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
            public init(url: String, text: String) { self.url = url; self.text = text }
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

extension Call where Input == NoInput, Output == TodoList { public static var listTodo: Self { .init(.listTodo) } }

public struct RequestChatInput: Encodable, Sendable, Equatable {
    public let bookingId: String

    public init?(action: TodoList.Action, rowID: String) {
        guard action.key == "message", case .object(let fields)? = action.request?.body,
              fields.count == 1, case .string(let bookingId)? = fields["bookingId"],
              !bookingId.isEmpty, rowID == "request:\(bookingId)" else { return nil }
        self.bookingId = bookingId
    }
}

extension Call where Input == RequestChatInput, Output == ThreadStarted { public static var startThreadForBooking: Self { .init(.startThread) } }
extension Call where Input == NoInput, Output == MePage { public static var getMePage: Self { .init(.getMePage) } }
