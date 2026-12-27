import Foundation

public enum FormMonthGrid {
    public static func zoned(_ base: Calendar = .current, timeZone: TimeZone?) -> Calendar {
        var calendar = base
        if let timeZone { calendar.timeZone = timeZone }
        return calendar
    }

    public static func monthStart(_ date: Date, calendar: Calendar) -> Date {
        let comps = calendar.dateComponents([.year, .month], from: date)
        return calendar.date(from: comps) ?? date
    }

    public static func shift(_ month: Date, byMonths: Int, calendar: Calendar) -> Date {
        calendar.date(byAdding: .month, value: byMonths, to: month) ?? month
    }

    public static func weeks(visibleMonth: Date, calendar: Calendar) -> [[Date?]] {
        guard let start = calendar.date(from: calendar.dateComponents([.year, .month], from: visibleMonth)),
              let range = calendar.range(of: .day, in: .month, for: start) else { return [] }
        let leading = calendar.component(.weekday, from: start) - 1
        var cells: [Date?] = Array(repeating: nil, count: leading)
        for day in range { cells.append(calendar.date(byAdding: .day, value: day - 1, to: start)) }
        while cells.count % 7 != 0 { cells.append(nil) }
        return stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0..<min($0 + 7, cells.count)]) }
    }

    public static func isSelected(day: Date, selection: Date, calendar: Calendar) -> Bool {
        calendar.isDate(day, inSameDayAs: selection)
    }

    public static func dayNumber(_ day: Date, calendar: Calendar) -> Int {
        calendar.component(.day, from: day)
    }

    public static func monthTitle(_ date: Date, timeZone: TimeZone, locale: Locale = .current) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = locale
        formatter.timeZone = timeZone
        formatter.dateFormat = "MMMM yyyy"
        return formatter.string(from: date)
    }

    public static func pick(day: Date, keepingTimeFrom selection: Date, calendar: Calendar) -> Date? {
        var comps = calendar.dateComponents([.year, .month, .day], from: day)
        let time = calendar.dateComponents([.hour, .minute, .second], from: selection)
        comps.hour = time.hour
        comps.minute = time.minute
        comps.second = time.second
        return calendar.date(from: comps)
    }

    public static func isDisabled(day: Date, lowerBound: Date?, calendar: Calendar) -> Bool {
        guard let lowerBound else { return false }
        return calendar.startOfDay(for: day) < calendar.startOfDay(for: lowerBound)
    }
}
