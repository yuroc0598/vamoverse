import Foundation

public enum StudentOrder {
    public static func hasNextLesson(_ client: Client) -> Bool { client.status != "archived" && client.upcoming > 0 }

    public static func sorted(_ clients: [Client]) -> [Client] {
        let upcoming = clients.filter(hasNextLesson).sorted { a, b in
            switch (a.nextSessionAt, b.nextSessionAt) {
            case let (x?, y?) where x != y: return x < y
            case (.some, nil): return true
            case (nil, .some): return false
            default: return byName(a, b)
            }
        }
        let past = clients.filter { !hasNextLesson($0) }.sorted { a, b in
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
