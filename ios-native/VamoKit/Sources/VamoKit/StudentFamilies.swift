import Foundation

/// Students list grouping and filters (frame 34): siblings share one header "Kim family · Noah 13, Leo 9 · parent Dave"; a lone student has no header.
public enum StudentFamilies {
    public struct Group: Identifiable, Equatable, Sendable {
        public let id: String
        public let header: String?
        public let clients: [Client]
    }

    public enum Filter: String, CaseIterable, Identifiable, Sendable {
        case all, notPaid, juniors

        public var id: String { rawValue }

        public var label: String {
            switch self {
            case .all: "All"
            case .notPaid: "Not paid"
            case .juniors: "Juniors"
            }
        }

        public func includes(_ client: Client) -> Bool {
            switch self {
            case .all: true
            case .notPaid: client.owedCents > 0
            case .juniors: client.junior
            }
        }
    }

    /// Siblings are only ever joined by the server's stable contact id; a row without one stays on its own, and names or handles never match.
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

    /// Groups in the order of the existing next-lesson ordering (a family sits where its first member sits); members keep that order too.
    public static func groups(_ clients: [Client]) -> [Group] {
        var order: [String] = []
        var members: [String: [Client]] = [:]
        for client in StudentOrder.sorted(clients) {
            let k = key(client)
            if members[k] == nil { order.append(k) }
            members[k, default: []].append(client)
        }
        return order.map { Group(id: $0, header: header(members[$0] ?? []), clients: members[$0] ?? []) }
    }

    public static func shown(_ clients: [Client], filter: Filter, query: String) -> [Group] {
        groups(StudentSearch.filter(clients.filter(filter.includes), query: query))
    }

    /// "13 · UTR 4.5" (age and rating, whichever the server gave).
    public static func profileLine(_ client: Client) -> String? {
        let parts = [client.age.map(String.init), client.ratingText].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "Next: Tue Dec 1, 4:30 PM · Last: Nov 28" (both facts when both exist).
    public static func scheduleLine(_ client: Client, timeZone: String) -> String? {
        var parts: [String] = []
        if StudentOrder.hasNextLesson(client), case .at(let when) = client.nextSession { parts.append("Next: \(VamoFormat.weekdayTime(when, timeZone: timeZone))") }
        if let last = client.lastSessionAt { parts.append("Last: \(VamoFormat.monthDay(last, timeZone: timeZone))") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}
