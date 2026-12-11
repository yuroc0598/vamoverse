import Foundation

public enum SessionMoveClash {
    public static let title = "You're busy then"
    public static let moveAnyway = "Move anyway"
    public static let back = "Back"

    public static func isClash(reason: String?) -> Bool {
        reason == "overlap_booked" || reason == "overlap_empty"
    }

    public struct Clash: Sendable, Equatable {
        public let title: String
        public let startsAt: Date
        public let endsAt: Date
        public let timeZone: String
    }

    public static func clash(from error: APIError) -> Clash? {
        guard case .object(let clash)? = error.details?["clash"] else { return nil }
        guard case .string(let title)? = clash["title"],
              case .string(let startText)? = clash["startsAt"],
              case .string(let endText)? = clash["endsAt"],
              case .string(let timeZone)? = clash["timezone"],
              let startsAt = isoDate(startText), let endsAt = isoDate(endText) else { return nil }
        return Clash(title: title, startsAt: startsAt, endsAt: endsAt, timeZone: timeZone)
    }

    public static func shortTime(_ date: Date, timeZone: String) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        let hour = parts.hour ?? 0
        let minute = parts.minute ?? 0
        let hour12 = hour % 12 == 0 ? 12 : hour % 12
        let period = hour < 12 ? "AM" : "PM"
        return minute == 0 ? "\(hour12) \(period)" : "\(hour12):\(minute < 10 ? "0" : "")\(minute) \(period)"
    }

    public static func shortRange(start: Date, end: Date, timeZone: String) -> String {
        let first = shortTime(start, timeZone: timeZone)
        let second = shortTime(end, timeZone: timeZone)
        guard first.suffix(2) == second.suffix(2) else { return "\(first)–\(second)" }
        return "\(first.dropLast(3))–\(second)"
    }

    public static func message(for error: APIError) -> String {
        guard let clash = clash(from: error) else { return error.message }
        return "\(clash.title), \(shortRange(start: clash.startsAt, end: clash.endsAt, timeZone: clash.timeZone)), is at the same time."
    }

    private static func isoDate(_ text: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: text) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: text)
    }
}
