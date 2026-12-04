import Foundation

public struct WeekGutterRow: Sendable, Equatable {
    public let wallMinute: Int
    public let label: String
}

public struct WeekEntry: Sendable, Equatable, Identifiable {
    public let entry: GridEntry
    public let topMinutes: Int
    public let heightMinutes: Int
    public let column: Int
    public let columnCount: Int
    public let touchesRepeatedHour: Bool
    public let wallDistorted: Bool
    public var id: String { entry.id }
}

public struct WeekSlot: Sendable, Equatable {
    public let wallMinute: Int
    public let instants: [Date]
    public let free: Bool
}

public struct WeekColumn: Sendable, Equatable, Identifiable {
    public let date: String
    public let weekday: Int
    public let kind: DayFrame.Kind
    public let day: DayModelLayout
    public let entries: [WeekEntry]
    public let slots: [WeekSlot]
    public var id: String { date }
}

public struct WeekGridLayout: Sendable, Equatable {
    public let dates: [String]
    public let timezone: String
    public let windowStartMinute: Int
    public let windowEndMinute: Int
    public let gutter: [WeekGutterRow]
    public let columns: [WeekColumn]
    public let isStale: Bool

    static let defaultWindowStartMinute = 7 * 60
    static let defaultWindowEndMinute = 21 * 60
    static let minimumVisualMinutes = 15

    static func make(days: [DayModelLayout], timezone: String) -> WeekGridLayout? {
        guard days.count == 7, let zone = TimeZone(identifier: timezone) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone

        func wallMinute(_ instant: Date) -> Int {
            let parts = calendar.dateComponents([.hour, .minute], from: instant)
            return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
        }

        struct Raw {
            let entry: GridEntry
            let top: Int
            let height: Int
            let touches: Bool
            let distorted: Bool
        }

        var rawByDay: [[Raw]] = []
        for day in days {
            let frame = day.day.frame
            var raws: [Raw] = []
            for entry in day.layout.entries {
                let top = entry.clippedStart || entry.start <= frame.start ? 0 : wallMinute(entry.start)
                var bottom = entry.clippedEnd || entry.end >= frame.end ? 1440 : wallMinute(entry.end)
                if bottom == 0 { bottom = 1440 }
                let wallSpan = bottom - top
                let elapsedSpan = Int((min(entry.end, frame.end).timeIntervalSince(max(entry.start, frame.start)) / 60).rounded())
                let distorted = wallSpan != elapsedSpan
                let height = min(max(max(wallSpan, 0), minimumVisualMinutes), 1440 - top)
                var touches = false
                if case .fallBack(_, let first, let secondEnd) = frame.kind { touches = entry.start < secondEnd && entry.end > first }
                raws.append(Raw(entry: entry, top: top, height: height, touches: touches, distorted: distorted))
            }
            rawByDay.append(raws)
        }

        var windowStart = defaultWindowStartMinute
        var windowEnd = defaultWindowEndMinute
        let all = rawByDay.flatMap { $0 }
        if let earliest = all.map(\.top).min() { windowStart = min(windowStart, (earliest / 60) * 60) }
        if let latest = all.map({ $0.top + $0.height }).max() { windowEnd = max(windowEnd, ((latest + 59) / 60) * 60) }
        windowStart = max(0, windowStart)
        windowEnd = min(1440, windowEnd)

        var gutter: [WeekGutterRow] = []
        for minute in stride(from: windowStart, to: windowEnd, by: 60) {
            let clock = BookableHoursLine.clock(minute)
            gutter.append(WeekGutterRow(wallMinute: minute, label: "\(clock.text) \(clock.meridiem)"))
        }

        var columns: [WeekColumn] = []
        for (index, day) in days.enumerated() {
            let frame = day.day.frame
            let ordered = rawByDay[index].sorted { ($0.top, -$0.height, $0.entry.id) < ($1.top, -$1.height, $1.entry.id) }
            var columnEnds: [Int] = []
            var clusterStart = 0
            var clusterEnd = Int.min
            var assigned: [(raw: Raw, column: Int)] = []
            var counts = Array(repeating: 1, count: ordered.count)
            for (position, raw) in ordered.enumerated() {
                if raw.top >= clusterEnd, position > 0 {
                    for k in clusterStart..<position { counts[k] = columnEnds.count }
                    columnEnds = []
                    clusterStart = position
                    clusterEnd = Int.min
                }
                var column = columnEnds.firstIndex { $0 <= raw.top } ?? -1
                if column < 0 { columnEnds.append(0); column = columnEnds.count - 1 }
                columnEnds[column] = raw.top + raw.height
                clusterEnd = max(clusterEnd, raw.top + raw.height)
                assigned.append((raw, column))
            }
            if !ordered.isEmpty { for k in clusterStart..<ordered.count { counts[k] = columnEnds.count } }
            let entries = assigned.enumerated().map { position, pair in
                WeekEntry(entry: pair.raw.entry, topMinutes: pair.raw.top - windowStart, heightMinutes: pair.raw.height, column: pair.column, columnCount: counts[position],
                          touchesRepeatedHour: pair.raw.touches, wallDistorted: pair.raw.distorted)
            }

            var slots: [WeekSlot] = []
            for minute in stride(from: windowStart, to: windowEnd, by: 60) {
                var instants: [Date] = []
                for offset in stride(from: 0, to: frame.lengthMinutes, by: 60) {
                    let instant = frame.start.addingTimeInterval(TimeInterval(offset * 60))
                    if wallMinute(instant) == minute { instants.append(instant) }
                }
                let free = !instants.isEmpty && instants.allSatisfy { instant in
                    let end = instant.addingTimeInterval(3600)
                    return !day.layout.entries.contains { $0.start < end && instant < $0.end }
                }
                slots.append(WeekSlot(wallMinute: minute, instants: instants, free: free))
            }
            let weekday = day.day.weekday
            columns.append(WeekColumn(date: day.day.date, weekday: weekday, kind: frame.kind, day: day, entries: entries, slots: slots))
        }
        return WeekGridLayout(dates: days.map { $0.day.date }, timezone: timezone, windowStartMinute: windowStart, windowEndMinute: windowEnd, gutter: gutter, columns: columns, isStale: days.contains { $0.isStale })
    }
}

public enum WeekModelRender: Sendable, Equatable {
    case grid(WeekGridLayout)
    case useList([String: DayListReason])
}

extension CalendarModel {
    public func renderWeek() -> WeekModelRender {
        guard let scope, scope.view == .week, dates.count == 7 else { return .useList(Dictionary(uniqueKeysWithValues: dates.map { ($0, DayListReason.notLoaded) })) }
        var layouts: [DayModelLayout] = []
        var reasons: [String: DayListReason] = [:]
        for date in dates {
            switch renderDay(date) {
            case .layout(let layout): layouts.append(layout)
            case .useList(let reason): reasons[date] = reason
            }
        }
        guard reasons.isEmpty, let timezone = providerTimezone, let week = WeekGridLayout.make(days: layouts, timezone: timezone) else {
            return .useList(reasons.isEmpty ? Dictionary(uniqueKeysWithValues: dates.map { ($0, DayListReason.layoutUnsupported) }) : reasons)
        }
        return .grid(week)
    }
}
