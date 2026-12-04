import Foundation

public enum GridCopy {
    public static let busy = "Busy"
}

public struct GridHourRow: Sendable, Equatable, Identifiable {
    public let offsetMinutes: Int
    public let start: Date
    public let label: String
    public let repeatedWallHour: Bool
    public var id: Int { offsetMinutes }
}

public enum GridEntryKind: String, Sendable, Equatable {
    case booked, busy
}

public struct GridEntry: Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: GridEntryKind
    public let sourceId: String
    public let start: Date
    public let end: Date
    public let topMinutes: Int
    public let heightMinutes: Int
    public let column: Int
    public let columnCount: Int
    public let clippedStart: Bool
    public let clippedEnd: Bool
    public let cancelled: Bool
    public let timeText: String
    public let visibleLabel: String
    public let accessibilityLabel: String
}

public struct DayGridLayout: Sendable, Equatable {
    public static let minimumVisualMinutes = 15
    public static let defaultWindowStartHour = 7
    public static let defaultWindowEndHour = 21

    public let date: String
    public let timeZoneId: String
    public let dayStart: Date
    public let dayEnd: Date
    public let dayLengthMinutes: Int
    public let windowStartMinutes: Int
    public let windowEndMinutes: Int
    public let rows: [GridHourRow]
    public let entries: [GridEntry]
    public let busyKnown: Bool
    public let outsideDay: Int

    public var windowMinutes: Int { windowEndMinutes - windowStartMinutes }

    public static func make(date: String, timeZoneId: String, items: [CalendarItem], blocks: [CalendarBlock]?) -> DayGridLayout? {
        guard let zone = TimeZone(identifier: timeZoneId) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = date.split(separator: "-", omittingEmptySubsequences: false).compactMap { Int($0) }
        guard date.count == 10, parts.count == 3,
              let noon = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)) else { return nil }
        let back = calendar.dateComponents([.year, .month, .day], from: noon)
        guard back.year == parts[0], back.month == parts[1], back.day == parts[2],
              let nextNoon = calendar.date(byAdding: .day, value: 1, to: noon) else { return nil }
        let dayStart = calendar.startOfDay(for: noon)
        let dayEnd = calendar.startOfDay(for: nextNoon)
        let dayLength = Int((dayEnd.timeIntervalSince(dayStart) / 60).rounded())
        guard dayLength > 0 else { return nil }

        struct Source {
            let id: String
            let kind: GridEntryKind
            let sourceId: String
            let start: Date
            let end: Date
            let cancelled: Bool
            let timeText: String
            let visible: String
            let accessible: String
        }
        var sources: [Source] = []
        for item in items {
            sources.append(Source(id: "item:\(item.id)", kind: .booked, sourceId: item.id, start: item.startsAt, end: item.endsAt, cancelled: item.cancelled,
                                  timeText: item.timeText, visible: item.title, accessible: "\(item.title), \(item.timeText)"))
        }
        for block in blocks ?? [] {
            var spoken = "\(GridCopy.busy), \(block.timeText)"
            if let repeatText = block.repeatText, !repeatText.isEmpty { spoken += ", \(repeatText)" }
            sources.append(Source(id: "busy:\(block.id):\(Int(block.startsAt.timeIntervalSince1970))", kind: .busy, sourceId: block.id, start: block.startsAt, end: block.endsAt,
                                  cancelled: false, timeText: block.timeText, visible: GridCopy.busy, accessible: spoken))
        }

        struct Placed {
            let source: Source
            let top: Int
            let height: Int
            let clippedStart: Bool
            let clippedEnd: Bool
        }
        var placed: [Placed] = []
        var outside = 0
        for source in sources {
            let startMinute = Int(floor(source.start.timeIntervalSince(dayStart) / 60))
            let endMinute = Int(ceil(source.end.timeIntervalSince(dayStart) / 60))
            if (endMinute <= 0 && startMinute < 0) || startMinute >= dayLength { outside += 1; continue }
            let top = max(startMinute, 0)
            let bottom = min(max(endMinute, startMinute), dayLength)
            let height = max(bottom - top, minimumVisualMinutes)
            placed.append(Placed(source: source, top: top, height: min(height, dayLength - top), clippedStart: startMinute < 0, clippedEnd: endMinute > dayLength))
        }

        func elapsed(hour: Int) -> Int {
            guard let instant = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: dayStart, matchingPolicy: .nextTime) else { return hour * 60 }
            return Int((instant.timeIntervalSince(dayStart) / 60).rounded())
        }
        var windowStart = (elapsed(hour: defaultWindowStartHour) / 60) * 60
        var windowEnd = ((elapsed(hour: defaultWindowEndHour) + 59) / 60) * 60
        if let earliest = placed.map(\.top).min() { windowStart = min(windowStart, (earliest / 60) * 60) }
        if let latest = placed.map({ $0.top + $0.height }).max() { windowEnd = max(windowEnd, ((latest + 59) / 60) * 60) }
        let maxEnd = ((dayLength + 59) / 60) * 60
        windowStart = max(0, windowStart)
        windowEnd = min(windowEnd, maxEnd)

        var seenWall = Set<Int>()
        var rows: [GridHourRow] = []
        for offset in stride(from: 0, to: maxEnd, by: 60) {
            let instant = dayStart.addingTimeInterval(TimeInterval(offset * 60))
            let wall = calendar.dateComponents([.hour, .minute], from: instant)
            let wallMinutes = (wall.hour ?? 0) * 60 + (wall.minute ?? 0)
            let repeated = !seenWall.insert(wallMinutes).inserted
            guard offset >= windowStart, offset < windowEnd else { continue }
            let clock = BookableHoursLine.clock(wallMinutes)
            rows.append(GridHourRow(offsetMinutes: offset, start: instant, label: "\(clock.text) \(clock.meridiem)", repeatedWallHour: repeated))
        }

        let ordered = placed.sorted { ($0.top, -$0.height, $0.source.id) < ($1.top, -$1.height, $1.source.id) }
        var columnEnds: [Int] = []
        var clusterStart = 0
        var clusterEnd = Int.min
        var assigned: [(placed: Placed, column: Int)] = []
        var counts: [Int] = Array(repeating: 1, count: ordered.count)
        for (index, entry) in ordered.enumerated() {
            if entry.top >= clusterEnd, index > 0 {
                let used = columnEnds.count
                for k in clusterStart..<index { counts[k] = used }
                columnEnds = []
                clusterStart = index
                clusterEnd = Int.min
            }
            var column = columnEnds.firstIndex { $0 <= entry.top } ?? -1
            if column < 0 { columnEnds.append(0); column = columnEnds.count - 1 }
            columnEnds[column] = entry.top + entry.height
            clusterEnd = max(clusterEnd, entry.top + entry.height)
            assigned.append((entry, column))
        }
        if !ordered.isEmpty { for k in clusterStart..<ordered.count { counts[k] = columnEnds.count } }

        let entries = assigned.enumerated().map { index, pair in
            GridEntry(id: pair.placed.source.id, kind: pair.placed.source.kind, sourceId: pair.placed.source.sourceId, start: pair.placed.source.start, end: pair.placed.source.end,
                      topMinutes: pair.placed.top - windowStart, heightMinutes: pair.placed.height, column: pair.column, columnCount: counts[index],
                      clippedStart: pair.placed.clippedStart, clippedEnd: pair.placed.clippedEnd, cancelled: pair.placed.source.cancelled,
                      timeText: pair.placed.source.timeText, visibleLabel: pair.placed.source.visible, accessibilityLabel: pair.placed.source.accessible)
        }
        return DayGridLayout(date: date, timeZoneId: timeZoneId, dayStart: dayStart, dayEnd: dayEnd, dayLengthMinutes: dayLength, windowStartMinutes: windowStart,
                             windowEndMinutes: windowEnd, rows: rows, entries: entries, busyKnown: blocks != nil, outsideDay: outside)
    }
}
