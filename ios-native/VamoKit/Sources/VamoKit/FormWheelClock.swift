import Foundation

public struct FormWheelTime: Sendable, Equatable {
    public var hour: Int
    public var minute: Int
    public var period: Int

    public init(hour: Int, minute: Int, period: Int) {
        self.hour = hour; self.minute = minute; self.period = period
    }
}

public enum FormWheelClock {
    public static func read(_ date: Date, calendar: Calendar) -> FormWheelTime {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        let hour24 = parts.hour ?? 9
        var hour12 = hour24 % 12
        if hour12 == 0 { hour12 = 12 }
        return FormWheelTime(hour: hour12, minute: min(((parts.minute ?? 0) + 7) / 15, 3) * 15, period: hour24 < 12 ? 0 : 1)
    }

    public static func write(_ value: FormWheelTime, keepingDayFrom selection: Date, calendar: Calendar, lowerBound: Date?, upperBound: Date?) -> Date? {
        var parts = calendar.dateComponents([.year, .month, .day], from: selection)
        parts.hour = (value.hour % 12) + value.period * 12
        parts.minute = value.minute
        parts.second = 0
        guard let date = calendar.date(from: parts) else { return nil }
        if let lowerBound, date < lowerBound { return lowerBound }
        if let upperBound, date > upperBound { return upperBound }
        return date
    }
}
