import Foundation

public struct SessionsOfferedInput: Encodable, Sendable {
    public let scope: String
    public let from: String?
    public let to: String?
    public init(scope: String, from: String? = nil, to: String? = nil) { self.scope = scope; self.from = from; self.to = to }
}

public struct OfferedSession: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let offeringId: String?
    public let eventId: String?
    public let title: String
    public let kind: String
    public let startsAt: Date
    public let endsAt: Date
    public let timezone: String
    public let status: String
    public let totalCents: Int
    public let receivedCents: Int?
    public let counterpart: String?
    public let bookingAmountCents: Int?
    public let unsettled: Bool
    public var isOneToOne: Bool { kind == "private" || kind == "hitting" }
    public var hasIncome: Bool { totalCents > 0 }
    public var isEvent: Bool { eventId != nil }
}

extension OfferedSession {
    private enum Keys: String, CodingKey {
        case id, offeringId, eventId, title, kind, startsAt, endsAt, timezone, status, totalCents, receivedCents, counterpart, bookingAmountCents, unsettled
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        offeringId = try c.decodeIfPresent(String.self, forKey: .offeringId)
        eventId = try c.decodeIfPresent(String.self, forKey: .eventId)
        title = try c.decode(String.self, forKey: .title)
        kind = try c.decode(String.self, forKey: .kind)
        startsAt = try c.decode(Date.self, forKey: .startsAt)
        endsAt = try c.decode(Date.self, forKey: .endsAt)
        timezone = try c.decode(String.self, forKey: .timezone)
        status = try c.decodeIfPresent(String.self, forKey: .status) ?? "scheduled"
        totalCents = try c.decode(Int.self, forKey: .totalCents)
        receivedCents = try c.decodeIfPresent(Int.self, forKey: .receivedCents)
        counterpart = try c.decodeIfPresent(String.self, forKey: .counterpart)
        bookingAmountCents = try c.decodeIfPresent(Int.self, forKey: .bookingAmountCents)
        unsettled = try c.decodeIfPresent(Bool.self, forKey: .unsettled) ?? false
    }
}

public enum SessionsRows {
    public static func serviceLabel(kind: String) -> String {
        switch kind {
        case "hitting": return "Paid hitting"
        case "private": return "Private lesson"
        case "semi_private": return Labels.shared.offeringKind(kind)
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
