import Foundation

public enum FindCalendar {
    public static func weekday(_ date: String) -> Int? {
        guard let p = CivilDate.parse(date) else { return nil }
        let serial = StrictInstant.daysFromCivil(year: p.year, month: p.month, day: p.day)
        return ((serial % 7) + 11) % 7
    }

    public static let shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    public static let longMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    public static let horizonDays = 90
    public static let weekdayInitials = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    public static let weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    public static func monthKey(_ date: String) -> String { String(date.prefix(7)) }

    public static func isPickable(_ date: String, today: String) -> Bool {
        guard CivilDate.parse(date) != nil, let last = CivilDate.add(today, days: horizonDays) else { return false }
        return date >= today && date <= last
    }

    public static func civilDate(now: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1)
    }

    public static func shortLabel(_ date: String) -> String {
        guard let p = CivilDate.parse(date) else { return date }
        return "\(shortMonths[p.month - 1]) \(p.day)"
    }

    public static func longLabel(_ date: String) -> String {
        guard let p = CivilDate.parse(date), let day = weekday(date) else { return date }
        return "\(weekdayNames[day]), \(longMonths[p.month - 1]) \(p.day), \(p.year)"
    }

    public static func monthTitle(_ month: String) -> String {
        guard let p = CivilDate.parse(month + "-01") else { return month }
        return "\(longMonths[p.month - 1]) \(p.year)"
    }

    public static func shiftMonth(_ month: String, by step: Int) -> String? {
        guard let p = CivilDate.parse(month + "-01") else { return nil }
        let index = p.year * 12 + (p.month - 1) + step
        guard index >= 12 else { return nil }
        return String(format: "%04d-%02d", index / 12, index % 12 + 1)
    }

    public static func monthGrid(_ month: String) -> [String]? {
        guard let first = CivilDate.parse(month + "-01"), let lead = weekday(month + "-01") else { return nil }
        let count = StrictInstant.daysInMonth(year: first.year, month: first.month)
        let size = ((lead + count + 6) / 7) * 7
        let days = (0..<size).compactMap { CivilDate.add(month + "-01", days: $0 - lead) }
        return days.count == size ? days : nil
    }
}

public struct FindDateRange: Equatable, Sendable {
    public enum Quick: CaseIterable, Sendable {
        case today, tomorrow, weekend

        public var label: String {
            switch self {
            case .today: "Today"
            case .tomorrow: "Tomorrow"
            case .weekend: "This weekend"
            }
        }
    }

    public static let anyLabel = "Any day"

    public let from: String
    public let to: String
    public let quick: Quick?

    public init?(from: String, to: String, quick: Quick? = nil) {
        guard CivilDate.parse(from) != nil, CivilDate.parse(to) != nil else { return nil }
        self.from = min(from, to)
        self.to = max(from, to)
        self.quick = quick
    }

    public static func quick(_ choice: Quick, today: String) -> FindDateRange? {
        guard let day = FindCalendar.weekday(today) else { return nil }
        switch choice {
        case .today: return FindDateRange(from: today, to: today, quick: choice)
        case .tomorrow:
            guard let tomorrow = CivilDate.add(today, days: 1) else { return nil }
            return FindDateRange(from: tomorrow, to: tomorrow, quick: choice)
        case .weekend:
            guard let saturday = CivilDate.add(today, days: day == 0 ? -1 : (6 - day + 7) % 7), let sunday = CivilDate.add(saturday, days: 1) else { return nil }
            return FindDateRange(from: max(saturday, today), to: sunday, quick: choice)
        }
    }

    public func label(today: String) -> String {
        if let quick { return quick.label }
        if from == to {
            if from == today { return Quick.today.label }
            if from == CivilDate.add(today, days: 1) { return Quick.tomorrow.label }
            return FindCalendar.shortLabel(from)
        }
        if FindCalendar.monthKey(from) == FindCalendar.monthKey(to), let end = CivilDate.parse(to) { return "\(FindCalendar.shortLabel(from))–\(end.day)" }
        return "\(FindCalendar.shortLabel(from))–\(FindCalendar.shortLabel(to))"
    }

    public func contains(_ date: String) -> Bool { date >= from && date <= to }
}

public struct FindDateSelection: Equatable, Sendable {
    public private(set) var start: String?
    public private(set) var end: String?
    public private(set) var selectingEnd = false
    public private(set) var month: String

    public init(saved: FindDateRange?, today: String) {
        start = saved?.from
        end = saved?.to
        month = FindCalendar.monthKey(saved?.from ?? today)
    }

    public mutating func tap(_ date: String, today: String) {
        guard FindCalendar.isPickable(date, today: today) else { return }
        if !selectingEnd || start == nil {
            start = date
            end = date
            selectingEnd = true
        } else if let first = start {
            start = min(first, date)
            end = max(first, date)
            selectingEnd = false
        }
    }

    public mutating func move(_ step: Int, today: String) {
        guard let next = FindCalendar.shiftMonth(month, by: step), next >= FindCalendar.monthKey(today), next <= lastMonth(today) else { return }
        month = next
    }

    private func lastMonth(_ today: String) -> String { FindCalendar.monthKey(CivilDate.add(today, days: FindCalendar.horizonDays) ?? today) }

    public func canGoForward(today: String) -> Bool {
        guard let next = FindCalendar.shiftMonth(month, by: 1) else { return false }
        return next <= lastMonth(today)
    }

    public func canGoBack(today: String) -> Bool {
        guard let previous = FindCalendar.shiftMonth(month, by: -1) else { return false }
        return previous >= FindCalendar.monthKey(today)
    }

    public func isSelected(_ date: String) -> Bool {
        guard let start else { return false }
        return date >= start && date <= (end ?? start)
    }

    public var range: FindDateRange? {
        guard let start else { return nil }
        return FindDateRange(from: start, to: end ?? start)
    }

    public var canApply: Bool { start != nil }

    public func hint(today: String) -> String {
        guard let range else { return "Pick a date, or two dates for a range." }
        return "\(range.label(today: today)) · " + (selectingEnd ? "Tap another date for a range, or apply." : "Apply this date range.")
    }
}

public struct FindTimeRange: Equatable, Sendable {
    public enum Quick: CaseIterable, Sendable {
        case morning, afternoon, evening

        public var label: String {
            switch self {
            case .morning: "Morning"
            case .afternoon: "Afternoon"
            case .evening: "Evening"
            }
        }

        public var minutes: ClosedRange<Int> {
            switch self {
            case .morning: 0...719
            case .afternoon: 720...1019
            case .evening: 1020...1439
            }
        }
    }

    public static let anyLabel = "Any time"
    public static let invalidEnd = "Choose an end time after the start."
    public static let shortcutLabel = "Tomorrow · 3–5 PM"
    public static let defaultFrom = 900
    public static let defaultTo = 1020

    public let fromMinutes: Int
    public let toMinutes: Int
    public let quick: Quick?

    public init?(from: Int, to: Int, quick: Quick? = nil) {
        guard (0...1439).contains(from), (0...1439).contains(to), from < to else { return nil }
        fromMinutes = from
        toMinutes = to
        self.quick = quick
    }

    public init(_ choice: Quick) {
        fromMinutes = choice.minutes.lowerBound
        toMinutes = choice.minutes.upperBound
        quick = choice
    }

    public static func clock(_ minutes: Int) -> String {
        var hour = minutes / 60
        let minute = minutes % 60
        let suffix = hour >= 12 ? "PM" : "AM"
        hour = hour % 12 == 0 ? 12 : hour % 12
        return minute == 0 ? "\(hour) \(suffix)" : "\(hour):\(minute < 10 ? "0" : "")\(minute) \(suffix)"
    }

    public var label: String {
        if let quick { return quick.label }
        let start = Self.clock(fromMinutes), end = Self.clock(toMinutes)
        return start.suffix(2) == end.suffix(2) ? "\(start.dropLast(3))–\(end)" : "\(start)–\(end)"
    }

    public static func minutes(of date: Date, calendar: Calendar) -> Int {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
    }

    public static func date(minutes: Int, on reference: Date, calendar: Calendar) -> Date {
        calendar.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: reference) ?? reference
    }

    public static func validated(from: Int, to: Int) -> Result<FindTimeRange, FindTimeError> {
        if let range = FindTimeRange(from: from, to: to) { return .success(range) }
        return .failure(.endBeforeStart)
    }
}

public enum FindTimeError: Error, Equatable, Sendable {
    case endBeforeStart

    public var message: String { FindTimeRange.invalidEnd }
}

public struct FindPriceRange: Equatable, Sendable {
    public static let floor = 0
    public static let ceiling = 150
    public static let step = 5
    public static let anyLabel = "Any price"

    public let low: Int
    public let high: Int

    public init?(low: Int, high: Int) {
        let snapped = (Self.snap(low), Self.snap(high))
        guard snapped.0 <= snapped.1 else { return nil }
        self.low = snapped.0
        self.high = snapped.1
    }

    public static func snap(_ value: Int) -> Int {
        let clamped = min(max(value, floor), ceiling)
        return ((clamped + step / 2) / step) * step
    }

    public static func active(low: Int, high: Int) -> FindPriceRange? {
        guard let range = FindPriceRange(low: low, high: high), !range.isFullRange else { return nil }
        return range
    }

    public var isFullRange: Bool { low == Self.floor && high == Self.ceiling }

    public var isOpenEnded: Bool { high == Self.ceiling }

    public var label: String { Self.text(low: low, high: high) }

    public static func text(low: Int, high: Int) -> String { "$\(low) – $\(high)\(high == ceiling ? "+" : "")" }

    public var minPriceCents: Int? { low > Self.floor ? low * 100 : nil }

    public var maxPriceCents: Int? { isOpenEnded ? nil : high * 100 }

    public func moving(low newLow: Int) -> FindPriceRange? {
        FindPriceRange(low: min(Self.snap(newLow), high), high: high)
    }

    public func moving(high newHigh: Int) -> FindPriceRange? {
        FindPriceRange(low: low, high: max(Self.snap(newHigh), low))
    }

    public static let full = FindPriceRange(low: floor, high: ceiling)!
}
