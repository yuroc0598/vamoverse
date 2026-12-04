import Foundation

public enum BlockUntilDates {
    public static func instant(of civil: String, timeZoneId: String) -> Date? {
        DayFrame.make(date: civil, timeZoneId: timeZoneId)?.start
    }

    public static func civil(of instant: Date, timeZoneId: String) -> String? {
        guard let zone = TimeZone(identifier: timeZoneId) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = calendar.dateComponents([.year, .month, .day], from: instant)
        guard let year = parts.year, let month = parts.month, let day = parts.day else { return nil }
        func pad(_ value: Int, _ width: Int) -> String {
            let text = String(value)
            return String(repeating: "0", count: max(0, width - text.count)) + text
        }
        return "\(pad(year, 4))-\(pad(month, 2))-\(pad(day, 2))"
    }
}
