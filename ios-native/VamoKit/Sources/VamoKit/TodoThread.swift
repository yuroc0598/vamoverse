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
        public let titleMain: String?
        public let titleFor: String?
        public let context: String
        public let detail: String
        public let at: Date
        public let state: String
        public let outcome: String?
        public let completedAt: Date?
        public let pending: String?
        public let manual: Bool
        public let dueKind: String?
        public let held: Bool?
        public let path: String
        public let actions: [TodoList.Action]
        public let group: String?
        public let dueAt: Date?
        public let dueSoon: Bool?
        public let days: [TodoDay]?
        public let sessionKind: String?
        public let people: [TodoPersonRef]?
        public let payee: TodoList.Person?
        public let amount: TodoAmount?
        public let reason: TodoReason?
        public let note: String?
        public let rule: String?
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

        public var isDone: Bool { state == "done" }
        public func moveTerms(_ tail: String?) -> String? {
            guard let change else { return nil }
            if change.state == "applied" { return isDone || rule?.isEmpty != false ? nil : rule }
            return change.state == "open" ? tail.map(MoveCardFormat.capitalized) : nil
        }
        public var primary: TodoList.Action? { isDone ? nil : actions.first }
        public var secondary: TodoList.Action? { isDone || actions.count < 2 ? nil : actions[1] }
        public var secondLine: String { isDone ? (outcome ?? "") : (pending ?? context) }
        /// A secondary action the server guards with a confirmation closes or declines something, so it reads as destructive (red text), as in r6.
        public var secondaryIsDestructive: Bool { secondary?.confirm != nil }
        public var isDueSoon: Bool { dueSoon == true }

        private enum Keys: String, CodingKey {
            case id, kind, title, titleMain, titleFor, context, detail, at, state, outcome, completedAt, pending, manual, dueKind, held, path, actions,
                 group, dueAt, dueSoon, days, sessionKind, people, payee, amount, reason, note, rule, allowed, change, attendance, invite, join, lessonRequest,
                 level, levelNeeds, spotsLeft, sentAt
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            id = try c.decode(String.self, forKey: .id)
            kind = try c.decode(String.self, forKey: .kind)
            title = try c.decode(String.self, forKey: .title)
            titleMain = try c.decodeIfPresent(String.self, forKey: .titleMain)
            titleFor = try c.decodeIfPresent(String.self, forKey: .titleFor)
            context = try c.decode(String.self, forKey: .context)
            detail = try c.decode(String.self, forKey: .detail)
            at = try c.decode(Date.self, forKey: .at)
            state = try c.decode(String.self, forKey: .state)
            outcome = try c.decodeIfPresent(String.self, forKey: .outcome)
            completedAt = try c.decodeIfPresent(Date.self, forKey: .completedAt)
            pending = try c.decodeIfPresent(String.self, forKey: .pending)
            manual = try c.decode(Bool.self, forKey: .manual)
            dueKind = try c.decodeIfPresent(String.self, forKey: .dueKind)
            held = try c.decodeIfPresent(Bool.self, forKey: .held)
            path = try c.decode(String.self, forKey: .path)
            actions = try c.decode([TodoList.Action].self, forKey: .actions)
            group = try c.decodeIfPresent(String.self, forKey: .group)
            dueAt = try c.decodeIfPresent(Date.self, forKey: .dueAt)
            dueSoon = try c.decodeIfPresent(Bool.self, forKey: .dueSoon)
            days = try c.decodeIfPresent([TodoDay].self, forKey: .days)
            sessionKind = try c.decodeIfPresent(String.self, forKey: .sessionKind)
            people = try c.decodeIfPresent([TodoPersonRef].self, forKey: .people)
            payee = (try? c.decodeIfPresent(TodoList.Person.self, forKey: .payee)) ?? nil
            amount = try c.decodeIfPresent(TodoAmount.self, forKey: .amount)
            reason = try c.decodeIfPresent(TodoReason.self, forKey: .reason)
            note = try c.decodeIfPresent(String.self, forKey: .note)
            rule = try c.decodeIfPresent(String.self, forKey: .rule)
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
    }

    public struct TodoDay: Decodable, Sendable, Equatable {
        public let date: String
        public let label: String
        public let changed: Bool
        public let oldPlace: String?
        public let newPlace: String?

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            date = (try c.decodeIfPresent(String.self, forKey: .date)) ?? ""
            label = (try c.decodeIfPresent(String.self, forKey: .label)) ?? ""
            changed = (try c.decodeIfPresent(Bool.self, forKey: .changed)) ?? false
            oldPlace = try c.decodeIfPresent(String.self, forKey: .oldPlace)
            newPlace = try c.decodeIfPresent(String.self, forKey: .newPlace)
        }

        private enum Keys: String, CodingKey { case date, label, changed, oldPlace, newPlace }
    }

    public struct TodoPersonRef: Decodable, Sendable, Equatable {
        public let playerId: String?
        public let name: String
    }

    public struct TodoAmount: Decodable, Sendable, Equatable {
        public let text: String
        public let cents: Int?
    }

    public struct TodoReason: Decodable, Sendable, Equatable {
        public let key: String
        public let label: String
    }

    public let count: Int
    public let pinned: Pinned
    public let open: [Item]
    public let done: [Item]
    public let history: History
}

public struct TodoThreadInput: Encodable, Sendable, Equatable {
    public let includeDone: Bool

    public init(includeDone: Bool = true) { self.includeDone = includeDone }
}

public struct TodoItemInput: Encodable, Sendable, Equatable {
    public let itemId: String
    public init(itemId: String) { self.itemId = itemId }
}

extension Call where Input == TodoThreadInput, Output == TodoThread { public static var getTodoThread: Self { .init(.getTodoThread) } }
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
    public static let confirmMoneyNote = "Only confirm money you already have."
    public static let moneyKinds: Set<String> = ["pay", "claim", "claim_check"]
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

public struct TodoIfAbsent: Decodable, Sendable, Equatable {
    public let text: String
}

public struct TodoAttendancePlayer: Decodable, Sendable, Equatable, Identifiable {
    public let playerId: String
    public let name: String
    public let photoUrl: String?
    public let present: Bool
    public let ifAbsent: TodoIfAbsent?

    public var id: String { playerId }

    private enum Keys: String, CodingKey { case playerId, name, photoUrl, present, ifAbsent }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        playerId = try c.decode(String.self, forKey: .playerId)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        photoUrl = try? c.decodeIfPresent(String.self, forKey: .photoUrl)
        present = (try? c.decodeIfPresent(Bool.self, forKey: .present)) ?? true
        ifAbsent = try? c.decodeIfPresent(TodoIfAbsent.self, forKey: .ifAbsent)
    }
}

public struct TodoAttendanceData: Decodable, Sendable, Equatable {
    public let version: String
    public let players: [TodoAttendancePlayer]

    private enum Keys: String, CodingKey { case version, players }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        version = (try? c.decodeIfPresent(String.self, forKey: .version)) ?? ""
        players = (try? c.decodeIfPresent([TodoAttendancePlayer].self, forKey: .players)) ?? []
    }
}

public enum TodoAttendanceLines {
    public static let changed = "This attendance changed. Check it again."

    public static func firstName(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    public static func isPresent(_ player: TodoAttendancePlayer, present: [String: Bool]) -> Bool {
        present[player.playerId] ?? true
    }

    public static func absentIds(players: [TodoAttendancePlayer], present: [String: Bool]) -> [String] {
        players.filter { !isPresent($0, present: present) }.map(\.playerId)
    }

    public static func saveLabel(players: [TodoAttendancePlayer], present: [String: Bool]) -> String {
        let absent = players.filter { !isPresent($0, present: present) }
        if absent.isEmpty { return "Everyone came" }
        if absent.count == 1, let one = absent.first { return "Save · \(firstName(one.name)) absent" }
        return "Save · \(players.count - absent.count) of \(players.count) came"
    }

    public static func moneyLines(players: [TodoAttendancePlayer], present: [String: Bool]) -> [String] {
        let absent = players.filter { !isPresent($0, present: present) }.compactMap { player -> (String, String)? in
            guard let text = player.ifAbsent?.text, !text.isEmpty else { return nil }
            return (player.name, text)
        }
        if absent.count == 1, let one = absent.first { return [one.1] }
        return absent.map { "\(firstName($0.0)) · \($0.1)" }
    }

    public static func saveBody(version: String, absentIds: [String]) -> JSONValue {
        .object(["version": .string(version), "absentPlayerIds": .array(absentIds.map(JSONValue.string))])
    }

    public static func conflictData(from error: APIError) -> TodoAttendanceData? {
        guard error.status == 409 else { return nil }
        return MoveConflict.value(from: error, key: "attendance")
    }
}

public enum TodoLineFormat {
    public static func leaf(days: [TodoThread.TodoDay]?, fallback: Date?, now: Date, timeZone: TimeZone, firstOnly: Bool = false) -> (top: String, bottom: String)? {
        let days = days ?? []
        if days.count > 1 { return multiLeaf(days: days, now: now, timeZone: timeZone, firstOnly: firstOnly) }
        if let single = days.first, let pair = singleLeaf(day: single, now: now, timeZone: timeZone) { return pair }
        guard let fallback else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        if calendar.isDate(fallback, inSameDayAs: now) { return ("Today", "") }
        return (weekday(fallback, timeZone: timeZone), String(calendar.component(.day, from: fallback)))
    }

    public static func dueText(dueAt: Date, now: Date, timeZone: TimeZone, kind: String, dueKind: String? = nil, held: Bool? = nil) -> String {
        if dueKind == "spot_held" {
            return "Spot held until \(VamoFormat.hourTime(dueAt, timeZone: timeZone.identifier))"
        }
        if held == true {
            return "Held until \(VamoFormat.hourTime(dueAt, timeZone: timeZone.identifier))"
        }
        switch kind {
        case "pay", "claim", "claim_check": return "Pay by \(dayDate(dueAt, timeZone: timeZone))"
        case "invite", "invite_series", "event_invite", "join_request", "waiting", "offer":
            return MoveCardFormat.dueLabel(dueAt: dueAt, now: now, timeZone: timeZone)
        default: return "Due \(dayDate(dueAt, timeZone: timeZone))"
        }
    }

    public static func urgent(dueAt: Date, now: Date, dueSoon: Bool?) -> Bool {
        dueSoon == true || dueAt.timeIntervalSince(now) < 86400
    }

    private static func singleLeaf(day: TodoThread.TodoDay, now: Date, timeZone: TimeZone) -> (String, String)? {
        if day.label.lowercased() == "today" { return ("Today", "") }
        let parts = day.label.split(separator: " ")
        if parts.count == 2 { return (String(parts[0]), String(parts[1])) }
        guard let date = plainDate(day.date) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        if calendar.isDate(date, inSameDayAs: now) { return ("Today", "") }
        return (weekday(date, timeZone: calendar.timeZone), String(calendar.component(.day, from: date)))
    }

    private static func multiLeaf(days: [TodoThread.TodoDay], now: Date, timeZone: TimeZone, firstOnly: Bool) -> (String, String) {
        guard let first = days.first else { return ("", "") }
        if firstOnly {
            if let date = plainDate(first.date) {
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
                let number = String(calendar.component(.day, from: date))
                var local = Calendar(identifier: .gregorian)
                local.timeZone = timeZone
                if local.isDate(date, inSameDayAs: now) { return ("Today", number) }
                return (month(date), number)
            }
            let parts = first.label.split(separator: " ")
            if parts.count == 2 { return (String(parts[0]), String(parts[1])) }
            return ("", first.label)
        }
        let parsed = days.compactMap { plainDate($0.date) }
        guard parsed.count == days.count, !parsed.isEmpty else {
            return ("", days.map { $0.label.split(separator: " ").last.map(String.init) ?? "" }.joined(separator: ", "))
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        let sorted = parsed.sorted()
        let top = month(sorted.first ?? parsed[0])
        let dayNumbers = sorted.map { calendar.component(.day, from: $0) }
        if dayNumbers.count > 1, let firstDay = dayNumbers.first, let lastDay = dayNumbers.last,
           lastDay - firstDay + 1 == dayNumbers.count {
            return (top, "\(firstDay)–\(lastDay)")
        }
        if dayNumbers.count > 2, let firstDay = dayNumbers.first {
            return (top, "\(firstDay) +\(dayNumbers.count - 1)")
        }
        return (top, dayNumbers.map(String.init).joined(separator: ", "))
    }

    private static func plainDate(_ iso: String) -> Date? {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.timeZone = TimeZone(identifier: "UTC")
        fmt.dateFormat = "yyyy-MM-dd"
        return fmt.date(from: iso)
    }

    private static func weekday(_ date: Date, timeZone: TimeZone) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.timeZone = timeZone
        fmt.dateFormat = "EEE"
        return fmt.string(from: date)
    }

    private static func month(_ date: Date) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.timeZone = TimeZone(identifier: "UTC")
        fmt.dateFormat = "MMM"
        return fmt.string(from: date)
    }

    private static func dayDate(_ date: Date, timeZone: TimeZone) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.timeZone = timeZone
        fmt.dateFormat = "EEE, MMM d"
        return fmt.string(from: date)
    }
}
