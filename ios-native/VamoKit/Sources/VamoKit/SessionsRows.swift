import Foundation

public struct SessionsOfferedInput: Encodable, Sendable {
    public let scope: String
    public init(scope: String) { self.scope = scope }
}

public struct OfferedSession: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let offeringId: String
    public let title: String
    public let kind: String
    public let startsAt: Date
    public let endsAt: Date
    public let timezone: String
    public let totalCents: Int
    public let counterpart: String?
    public let bookingAmountCents: Int?
    public var isOneToOne: Bool { kind == "private" || kind == "hitting" }
    public var hasIncome: Bool { totalCents > 0 }
}

public enum SessionsRows {
    public static func serviceLabel(kind: String) -> String {
        switch kind {
        case "hitting": return "Paid hitting"
        case "private": return "Private lesson"
        case "semi_private": return "Semi-private lesson"
        case "group": return "Group lesson"
        default: return "Session"
        }
    }

    public static func timeRange(start: Date, end: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        func parts(_ date: Date) -> (hour: String, meridiem: String) {
            let h24 = calendar.component(.hour, from: date)
            let minute = calendar.component(.minute, from: date)
            let twelve = h24 % 12 == 0 ? 12 : h24 % 12
            let hour = minute == 0 ? "\(twelve)" : "\(twelve):\(minute < 10 ? "0" : "")\(minute)"
            return (hour, h24 >= 12 ? "PM" : "AM")
        }
        let first = parts(start)
        let last = parts(end)
        if first.meridiem == last.meridiem { return "\(first.hour)–\(last.hour) \(last.meridiem)" }
        return "\(first.hour) \(first.meridiem)–\(last.hour) \(last.meridiem)"
    }

    public static func detailLine(start: Date, end: Date, timeZone: TimeZone, prefix: String? = nil) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "E, MMM d"
        formatter.timeZone = timeZone
        let day = formatter.string(from: start)
        let line = "\(day) · \(timeRange(start: start, end: end, timeZone: timeZone))"
        guard let prefix, !prefix.isEmpty else { return line }
        return "\(prefix) \(line)"
    }

    public static func priceFree(_ text: String) -> String {
        var out = text.replacingOccurrences(of: #"\s*·\s*\$\s?[\d,]+(\.\d{1,2})?"#, with: "", options: .regularExpression)
        out = out.replacingOccurrences(of: #"\$\s?[\d,]+(\.\d{1,2})?\s*·\s*"#, with: "", options: .regularExpression)
        out = out.replacingOccurrences(of: #"\$\s?[\d,]+(\.\d{1,2})?"#, with: "", options: .regularExpression)
        return out.trimmingCharacters(in: .whitespaces)
    }
}
