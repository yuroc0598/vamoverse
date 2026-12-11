import Foundation

public enum StudentFamilies {
    public struct Group: Identifiable, Equatable, Sendable {
        public let id: String
        public let header: String?
        public let clients: [Client]
    }

    public enum Filter: String, CaseIterable, Identifiable, Sendable {
        case all, notPaid, lapsed

        public var id: String { rawValue }

        public var label: String {
            switch self {
            case .all: "All"
            case .notPaid: "Not paid"
            case .lapsed: "Not back in 30+ days"
            }
        }

        public func includes(_ client: Client, now: Date = Business.now()) -> Bool {
            switch self {
            case .all: true
            case .notPaid: client.owedCents > 0
            case .lapsed: StudentFamilies.isLapsed(client, now: now)
            }
        }
    }

    public static func isLapsed(_ client: Client, now: Date = Business.now()) -> Bool {
        guard let last = client.lastSessionAt, !StudentOrder.hasNextLesson(client, now: now) else { return false }
        return now.timeIntervalSince(last) >= 30 * 86400
    }

    public static func groupChips(_ clients: [Client], now: Date = Business.now()) -> [ClientGroup] {
        var seen = Set<String>()
        var out: [ClientGroup] = []
        for client in StudentOrder.sorted(clients, now: now) {
            for group in client.groups ?? [] where seen.insert(group.id).inserted {
                out.append(group)
            }
        }
        return out
    }

    public static func inGroup(_ client: Client, groupId: String) -> Bool {
        client.groups?.contains { $0.id == groupId } == true
    }

    public static func key(_ client: Client) -> String {
        guard client.junior, let id = client.contactUserId, !id.isEmpty else { return "solo:\(client.playerId)" }
        return "family:\(id)"
    }

    public static func firstName(_ name: String) -> String { String(name.split(separator: " ").first ?? Substring(name)) }

    public static func familyName(_ contactName: String) -> String {
        let parts = contactName.split(separator: " ")
        return parts.count > 1 ? String(parts.last!) : contactName
    }

    public static func header(_ members: [Client]) -> String? {
        guard members.count > 1, let first = members.first else { return nil }
        let kids = members.map { client in client.age.map { "\(firstName(client.playerName)) \($0)" } ?? firstName(client.playerName) }.joined(separator: ", ")
        return "\(familyName(first.contactName)) family · \(kids) · parent \(firstName(first.contactName))"
    }

    public static func groups(_ clients: [Client], now: Date = Business.now()) -> [Group] {
        var order: [String] = []
        var members: [String: [Client]] = [:]
        for client in StudentOrder.sorted(clients, now: now) {
            let k = key(client)
            if members[k] == nil { order.append(k) }
            members[k, default: []].append(client)
        }
        return order.map { Group(id: $0, header: header(members[$0] ?? []), clients: members[$0] ?? []) }
    }

    public static func shown(_ clients: [Client], filter: Filter, groupId: String? = nil, query: String, now: Date = Business.now()) -> [Group] {
        var list = clients.filter { filter.includes($0, now: now) }
        if let groupId { list = list.filter { inGroup($0, groupId: groupId) } }
        return groups(StudentSearch.filter(list, query: query), now: now)
    }

    public static func profileLine(_ client: Client) -> String? {
        profileLine(age: client.age, rating: client.ratingText)
    }

    public static func profileLine(age: Int?, rating: String?) -> String? {
        let parts = [age.map(String.init), rating].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    public static func scheduleLine(_ client: Client, timeZone: String, now: Date = Business.now()) -> String? {
        var parts: [String] = []
        if StudentOrder.hasNextLesson(client, now: now) {
            if case .at(let when) = client.nextSession { parts.append("Next: \(VamoFormat.weekdayMonthDayTime(when, timeZone: timeZone))") }
        } else {
            parts.append("Nothing booked")
        }
        if let last = client.lastEndedAt ?? client.lastSessionAt {
            parts.append("Last: \(VamoFormat.monthDay(last, timeZone: timeZone))")
        } else {
            parts.append("Last: none yet")
        }
        return parts.joined(separator: " · ")
    }
}
