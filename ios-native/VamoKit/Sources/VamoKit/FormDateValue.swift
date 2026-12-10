import Foundation

public enum FormDateValue {
    public static func text(_ date: Date, showsDate: Bool = true, showsTime: Bool = false, timeZone: TimeZone = .current, locale: Locale = .current) -> String {
        var parts: [String] = []
        if showsDate {
            let formatter = DateFormatter()
            formatter.dateFormat = "E, MMM d"
            formatter.timeZone = timeZone
            formatter.locale = locale
            parts.append(formatter.string(from: date))
        }
        if showsTime {
            let formatter = DateFormatter()
            formatter.dateFormat = "h:mm a"
            formatter.timeZone = timeZone
            formatter.locale = locale
            parts.append(formatter.string(from: date))
        }
        return parts.joined(separator: " ")
    }
}
