import Foundation

public enum MapsLink {
    private static let placeholders: Set<String> = ["not set", "tbd", "tba", "n/a", "na", "none", "unknown", "to be announced", "to be determined", "-", "–", "—", "?"]
    private static let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    public static func clean(_ text: String?) -> String? {
        guard let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty,
              !placeholders.contains(trimmed.lowercased()) else { return nil }
        return trimmed
    }

    public static func visible(_ text: String?) -> String? {
        guard let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }

    public static func query(name: String?, address: String?) -> String? {
        let parts = [clean(name), clean(address)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    public static func url(name: String?, address: String?) -> URL? {
        guard let query = query(name: name, address: address),
              let encoded = query.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        return URL(string: "https://maps.apple.com/?q=" + encoded)
    }

    public static func accessibilityLabel(name: String?, address: String?) -> String? {
        query(name: name, address: address).map { "Open \($0) in Maps" }
    }
}
