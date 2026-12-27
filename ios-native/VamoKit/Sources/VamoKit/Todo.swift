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
        public let group: String?
        public let dueAt: Date?
        public let dueSoon: Bool?
        public let days: [TodoThread.TodoDay]?
        public let sessionKind: String?
        public let people: [TodoThread.TodoPersonRef]?
        public let amount: TodoThread.TodoAmount?
        public let reason: TodoThread.TodoReason?
        public let note: String?
        public let allowed: [String]?
        public let change: MoveCard?
        public let attendance: TodoAttendanceData?
        public let invite: InviteCard?
        public let join: JoinCard?
        public let lessonRequest: LessonCard?
        public let level: String?
        public let levelNeeds: String?
        public let spotsLeft: Int?
        public let sentAt: Date?

        private enum Keys: String, CodingKey {
            case id, kind, text, detail, badge, path, actions, person, group, dueAt, dueSoon, days, sessionKind,
                 people, amount, reason, note, allowed, change, attendance, invite, join, lessonRequest, level, levelNeeds, spotsLeft, sentAt
        }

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
            group = try c.decodeIfPresent(String.self, forKey: .group)
            dueAt = try c.decodeIfPresent(Date.self, forKey: .dueAt)
            dueSoon = try c.decodeIfPresent(Bool.self, forKey: .dueSoon)
            days = try c.decodeIfPresent([TodoThread.TodoDay].self, forKey: .days)
            sessionKind = try c.decodeIfPresent(String.self, forKey: .sessionKind)
            people = try c.decodeIfPresent([TodoThread.TodoPersonRef].self, forKey: .people)
            amount = try c.decodeIfPresent(TodoThread.TodoAmount.self, forKey: .amount)
            reason = try c.decodeIfPresent(TodoThread.TodoReason.self, forKey: .reason)
            note = try c.decodeIfPresent(String.self, forKey: .note)
            allowed = try c.decodeIfPresent([String].self, forKey: .allowed)
            change = (try? c.decodeIfPresent(MoveCard.self, forKey: .change)) ?? nil
            attendance = (try? c.decodeIfPresent(TodoAttendanceData.self, forKey: .attendance)) ?? nil
            invite = (try? c.decodeIfPresent(InviteCard.self, forKey: .invite)) ?? nil
            join = (try? c.decodeIfPresent(JoinCard.self, forKey: .join)) ?? nil
            lessonRequest = (try? c.decodeIfPresent(LessonCard.self, forKey: .lessonRequest)) ?? nil
            level = try c.decodeIfPresent(String.self, forKey: .level)
            levelNeeds = try c.decodeIfPresent(String.self, forKey: .levelNeeds)
            spotsLeft = try c.decodeIfPresent(Int.self, forKey: .spotsLeft)
            sentAt = try c.decodeIfPresent(Date.self, forKey: .sentAt)
        }

        public init(id: String, kind: String, text: String, detail: String?, badge: Bool, path: String, actions: [Action], person: Person? = nil,
                    group: String? = nil, dueAt: Date? = nil, dueSoon: Bool? = nil, days: [TodoThread.TodoDay]? = nil,
                    sessionKind: String? = nil, people: [TodoThread.TodoPersonRef]? = nil, amount: TodoThread.TodoAmount? = nil,
                    reason: TodoThread.TodoReason? = nil, note: String? = nil, allowed: [String]? = nil, change: MoveCard? = nil,
                    attendance: TodoAttendanceData? = nil, invite: InviteCard? = nil, join: JoinCard? = nil, lessonRequest: LessonCard? = nil,
                    level: String? = nil, levelNeeds: String? = nil, spotsLeft: Int? = nil, sentAt: Date? = nil) {
            self.id = id
            self.kind = kind
            self.text = text
            self.detail = detail
            self.badge = badge
            self.path = path
            self.actions = actions
            self.person = person
            self.group = group
            self.dueAt = dueAt
            self.dueSoon = dueSoon
            self.days = days
            self.sessionKind = sessionKind
            self.people = people
            self.amount = amount
            self.reason = reason
            self.note = note
            self.allowed = allowed
            self.change = change
            self.attendance = attendance
            self.invite = invite
            self.join = join
            self.lessonRequest = lessonRequest
            self.level = level
            self.levelNeeds = levelNeeds
            self.spotsLeft = spotsLeft
            self.sentAt = sentAt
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
        public let methods: [String]?
        public let defaultMethod: String?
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
    public let follow: FollowCounts?
    public let setup: SetupState?

    private enum Keys: String, CodingKey { case groups, follow, setup }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        groups = try c.decode([Group].self, forKey: .groups)
        follow = (try? c.decodeIfPresent(FollowCounts.self, forKey: .follow)) ?? nil
        setup = (try? c.decodeIfPresent(SetupState.self, forKey: .setup)) ?? nil
    }
}

public struct SetupState: Decodable, Sendable, Equatable {
    public let step: String
}

extension Call where Input == TodoThreadInput, Output == TodoList { public static var listTodo: Self { .init(.listTodo) } }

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
