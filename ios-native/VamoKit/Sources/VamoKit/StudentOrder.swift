import Foundation

public enum StudentOrder {
    public static func hasNextLesson(_ client: Client, now: Date = Business.now()) -> Bool {
        guard client.status != "archived" else { return false }
        switch client.nextSession {
        case .at(let when): return when >= now
        case .noUpcoming: return false
        case .notSent: return client.upcoming > 0
        }
    }

    public static func sorted(_ clients: [Client], now: Date = Business.now()) -> [Client] {
        let upcoming = clients.filter { hasNextLesson($0, now: now) }.sorted { a, b in
            switch (a.nextSession, b.nextSession) {
            case let (.at(x), .at(y)) where x != y: return x < y
            case (.at, .at): return byName(a, b)
            case (.at, _): return true
            case (_, .at): return false
            default: return byName(a, b)
            }
        }
        let past = clients.filter { !hasNextLesson($0, now: now) }.sorted { a, b in
            switch (a.lastSessionAt, b.lastSessionAt) {
            case let (x?, y?) where x != y: return x > y
            case (.some, nil): return true
            case (nil, .some): return false
            default: return byName(a, b)
            }
        }
        return upcoming + past
    }

    private static func byName(_ a: Client, _ b: Client) -> Bool {
        let order = a.playerName.localizedCaseInsensitiveCompare(b.playerName)
        return order == .orderedSame ? a.playerId < b.playerId : order == .orderedAscending
    }
}

public enum StudentFact {
    public static func text(_ client: Client, timeZone: String, now: Date = Business.now()) -> String? {
        if StudentOrder.hasNextLesson(client, now: now) {
            guard case .at(let when) = client.nextSession else { return nil }
            return "Next: \(VamoFormat.weekdayMonthDayTime(when, timeZone: timeZone))"
        }
        return client.lastSessionAt.map { last($0, timeZone: timeZone) }
    }

    public static func last(_ date: Date, timeZone: String) -> String {
        "Last lesson: \(VamoFormat.monthDay(date, timeZone: timeZone))"
    }

    public static let noUpcoming = "No upcoming lessons."
}

public enum StudentSearch {
    public static func matches(_ client: Client, query: String) -> Bool {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let bare = text.hasPrefix("@") ? String(text.dropFirst()) : text
        if bare.isEmpty { return true }
        let username = (client.contactUsername ?? "").lowercased()
        if text.hasPrefix("@") { return username.hasPrefix(bare) }
        return client.playerName.lowercased().contains(bare) || client.contactName.lowercased().contains(bare) || username.hasPrefix(bare)
    }

    public static func filter(_ clients: [Client], query: String) -> [Client] {
        clients.filter { matches($0, query: query) }
    }
}
