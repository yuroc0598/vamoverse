import Foundation

public enum EventInviteFilter {
    public static func suggestions(clients: [Client], query: String, excludedIds: Set<String>, limit: Int = 4, audience: String? = nil) -> [Client] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty, !isPhoneQuery(query) else { return [] }
        return clients.filter { client in
            !excludedIds.contains(client.playerId)
                && audienceMatch(client: client, audience: audience)
                && (client.playerName.lowercased().contains(q) || client.contactName.lowercased().contains(q))
        }.prefix(limit).map { $0 }
    }

    // Juniors-only options invite juniors; adults-only invite non-juniors;
    // open (or unknown) audiences invite everyone. A 403 dead-end never renders.
    public static func audienceMatch(client: Client, audience: String?) -> Bool {
        switch audience {
        case "juniors": return client.junior
        case "adults": return !client.junior
        default: return true
        }
    }

    public static func phoneDigits(_ query: String) -> String? {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let digits = trimmed.filter(\.isWholeNumber)
        guard !digits.isEmpty, digits.count == trimmed.filter({ !$0.isWhitespace }).count else { return nil }
        return digits
    }

    public static func isPhoneQuery(_ query: String) -> Bool {
        guard let digits = phoneDigits(query) else { return false }
        return digits.count >= 10
    }

    public static func isShortPhone(_ query: String) -> Bool {
        guard let digits = phoneDigits(query) else { return false }
        return digits.count < 10
    }

    public static func parentLine(_ client: Client) -> String? {
        client.junior ? "Parent \(client.contactName)" : nil
    }
}
