import Foundation

public enum ChatEventDates {
    private static let short = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    private static let long = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    struct Civil: Equatable {
        let year: Int
        let month: Int
        let day: Int
    }

    static func civil(_ text: String) -> Civil? {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ $0.allSatisfy { $0.isASCII && $0.isNumber } }),
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]), (1...12).contains(month), day >= 1 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        guard let first = calendar.date(from: DateComponents(year: year, month: month, day: 1)),
              let days = calendar.range(of: .day, in: .month, for: first)?.count, day <= days else { return nil }
        return Civil(year: year, month: month, day: day)
    }

    private static func span(_ startDate: String, _ endDate: String) -> (Civil, Civil)? {
        guard let a = civil(startDate), let b = civil(endDate), (a.year, a.month, a.day) <= (b.year, b.month, b.day) else { return nil }
        return (a, b)
    }

    public static func text(startDate: String, endDate: String) -> String? {
        guard let (a, b) = span(startDate, endDate) else { return nil }
        if a == b { return "\(short[a.month - 1]) \(a.day)" }
        if a.year != b.year { return "\(short[a.month - 1]) \(a.day), \(a.year)–\(short[b.month - 1]) \(b.day), \(b.year)" }
        if a.month == b.month { return "\(short[a.month - 1]) \(a.day)–\(b.day)" }
        return "\(short[a.month - 1]) \(a.day)–\(short[b.month - 1]) \(b.day)"
    }

    public static func spoken(startDate: String, endDate: String) -> String? {
        guard let (a, b) = span(startDate, endDate) else { return nil }
        if a == b { return "\(long[a.month - 1]) \(a.day)" }
        if a.year != b.year { return "\(long[a.month - 1]) \(a.day), \(a.year) to \(long[b.month - 1]) \(b.day), \(b.year)" }
        if a.month == b.month { return "\(long[a.month - 1]) \(a.day) to \(b.day)" }
        return "\(long[a.month - 1]) \(a.day) to \(long[b.month - 1]) \(b.day)"
    }
}

extension MessageThread {
    public var eventDateText: String? {
        guard kind == "event", let eventDates else { return nil }
        return ChatEventDates.text(startDate: eventDates.startDate, endDate: eventDates.endDate)
    }

    public var eventDateSpoken: String? {
        guard kind == "event", let eventDates else { return nil }
        return ChatEventDates.spoken(startDate: eventDates.startDate, endDate: eventDates.endDate)
    }
}
