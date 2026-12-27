import Foundation

public enum GridCopy {
    public static let busy = "Busy"
    public static let available = "Available"
}

public struct GridHourRow: Sendable, Equatable, Identifiable {
    public let offsetMinutes: Int
    public let start: Date
    public let label: String
    public let repeatedWallHour: Bool
    public var id: Int { offsetMinutes }
}

public enum GridEntryKind: String, Sendable, Equatable {
    case booked, busy, occupied, available
}

public struct GridFragmentInfo: Sendable, Equatable {
    public let fragmentId: String
    public let occurrenceKey: String
    public let recurrence: AvailabilityRecurrence
    public let bookable: Bool
    public let clipped: Bool
    public let courtIntent: AvailabilityCourt.Intent
    public let courtState: AvailabilityCourt.State
    public let courtId: String?
    public let courtName: String?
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
    public var who: String? = nil
    public let startOffset: Int?
    public let endOffset: Int?
    public let fragment: GridFragmentInfo?
    public var pendingMove: CalendarPendingMove? = nil
}

public enum GridClash {
    public static func clashingIds(in entries: [GridEntry]) -> Set<String> {
        let live = entries.filter { ($0.kind == .booked || $0.kind == .occupied) && !$0.cancelled && $0.pendingMove?.hasTimeChange != true }
        var out = Set<String>()
        for a in live {
            for b in live where b.id != a.id {
                if a.start < b.end && a.end > b.start {
                    out.insert(a.id)
                    break
                }
            }
        }
        return out
    }
}

public struct WeekBox: Sendable, Equatable {
    public let top: Int
    public let bottom: Int
    public let count: Int

    public init(top: Int, bottom: Int, count: Int) {
        self.top = top
        self.bottom = bottom
        self.count = count
    }
}

public enum WeekOverlap {
    public static func merges(_ boxes: [WeekBox]) -> [[Int]] {
        var groups: [[Int]] = []
        var used = Set<Int>()
        let order = boxes.indices.sorted { (boxes[$0].top, boxes[$0].bottom) < (boxes[$1].top, boxes[$1].bottom) }
        for i in order {
            if used.contains(i) || boxes[i].count < 2 { continue }
            var group = [i]
            used.insert(i)
            var grown = true
            while grown {
                grown = false
                let lo = group.map { boxes[$0].top }.min() ?? 0
                let hi = group.map { boxes[$0].bottom }.max() ?? 0
                for j in order where !used.contains(j) && boxes[j].count > 1 {
                    if boxes[j].top < hi && boxes[j].bottom > lo {
                        group.append(j)
                        used.insert(j)
                        grown = true
                    }
                }
            }
            if group.count > 1 {
                groups.append(group.sorted())
            } else {
                used.remove(i)
            }
        }
        return groups
    }
}

public enum PendingMoveWeek {
    public struct Item: Sendable, Equatable {
        public let index: Int
        public let changeId: String
        public let top: Int
        public let bottom: Int

        public init(index: Int, changeId: String, top: Int, bottom: Int) {
            self.index = index
            self.changeId = changeId
            self.top = top
            self.bottom = bottom
        }
    }

    public static func merges(_ items: [Item]) -> [[Int]] {
        var out: [[Int]] = []
        for group in Dictionary(grouping: items, by: \.changeId).values {
            let boxes = group.map { WeekBox(top: $0.top, bottom: $0.bottom, count: 2) }
            for found in WeekOverlap.merges(boxes) {
                out.append(found.map { group[$0].index }.sorted())
            }
        }
        return out.sorted { ($0.first ?? 0) < ($1.first ?? 0) }
    }
}

public enum WeekLabel {
    public static func isOneOnOne(kind: String, kindDetail: String?) -> Bool {
        kindDetail == "private" || ["lesson", "private", "semi_private", "hitting"].contains(kind)
    }

    public static func firstName(_ who: String?) -> String? {
        guard let text = who?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { return nil }
        if text.hasPrefix("No ") { return nil }
        let parts = text.split(separator: " ")
        guard let first = parts.first, !first.allSatisfy(\.isNumber) else { return nil }
        if parts.count >= 3 && parts[1].lowercased() == "of" { return nil }
        return String(first)
    }

    public static func short(title: String, who: String?, kind: String, kindDetail: String?, teach: Bool) -> String {
        let parts = title.split(separator: "·").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if isOneOnOne(kind: kind, kindDetail: kindDetail) {
            if let name = firstName(who) { return name }
            if teach {
                if let last = parts.last, !isSessionNoun(last) {
                    return String(last.split(separator: " ").first ?? Substring(last))
                }
                return "1:1"
            }
            return parts.first ?? title
        }
        if teach { return parts.first ?? title }
        return title
    }

    private static func isSessionNoun(_ segment: String) -> Bool {
        let low = segment.lowercased()
        return low.contains("lesson") || low.contains("hitting") || low.contains("private") || low.contains("player")
    }
}

public enum GridLiveness {
    /// Shortest bookable unit: the 30-minute quantum today-slots round to.
    /// Cells shorter than this can never host a lesson.
    public static let minimumLiveMinutes = 30

    /// First bookable wall time at/after now, rounded up to the next 30-minute
    /// boundary in the given timezone (tomorrow midnight past 23:30).
    public static func cutoff(after now: Date, timeZoneId: String) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZoneId) ?? .current
        let dayStart = calendar.startOfDay(for: now)
        let hm = calendar.dateComponents([.hour, .minute], from: now)
        let rounded = (((hm.hour ?? 0) * 60 + (hm.minute ?? 0) + 29) / 30) * 30
        if rounded >= 1440 { return calendar.date(byAdding: .day, value: 1, to: dayStart) ?? dayStart }
        return calendar.date(bySettingHour: rounded / 60, minute: rounded % 60, second: 0, of: now) ?? dayStart
    }

    public static func isLive(kind: GridEntryKind, start: Date, end: Date, timeZoneId: String, now: Date) -> Bool {
        guard kind == .available else { return true }
        guard end.timeIntervalSince(start) >= TimeInterval(minimumLiveMinutes * 60) else { return false }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZoneId) ?? .current
        let from = calendar.dateComponents([.year, .month, .day], from: start)
        let today = calendar.dateComponents([.year, .month, .day], from: now)
        if from.year != today.year { return (from.year ?? 0) > (today.year ?? 0) }
        if from.month != today.month { return (from.month ?? 0) > (today.month ?? 0) }
        if (from.day ?? 0) != (today.day ?? 0) { return (from.day ?? 0) > (today.day ?? 0) }
        return end > now
    }
}

struct GridSource {
    let id: String
    let kind: GridEntryKind
    let sourceId: String
    let start: Date
    let end: Date
    let cancelled: Bool
    let timeText: String
    let visible: String
    let accessible: String
    var who: String? = nil
    var startOffset: Int? = nil
    var endOffset: Int? = nil
    var fragment: GridFragmentInfo? = nil
    var pendingMove: CalendarPendingMove? = nil
}

public struct GridBusyBlock: Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public let startsAt: Date
    public let endsAt: Date
    public let timeText: String
    public let weekly: Bool
    public let repeatText: String?

    public init(id: String, startsAt: Date, endsAt: Date, timeText: String, weekly: Bool, repeatText: String?) {
        self.id = id
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.timeText = timeText
        self.weekly = weekly
        self.repeatText = repeatText
    }

    public init(_ block: CalendarBlock) {
        self.init(id: block.id, startsAt: block.startsAt, endsAt: block.endsAt, timeText: block.timeText, weekly: block.weekly, repeatText: block.repeatText)
    }
}

public struct LayerFit: Sendable, Equatable {
    public enum Status: Sendable, Equatable { case ok, mismatch, partial, invalid }

    public let total: Int
    public let outside: Int
    public let invalid: Int

    public init(total: Int, outside: Int, invalid: Int) {
        self.total = total
        self.outside = outside
        self.invalid = invalid
    }

    public var drawn: Int { total - outside - invalid }

    public var status: Status {
        if invalid > 0 { return .invalid }
        if total == 0 || outside == 0 { return .ok }
        return outside == total ? .mismatch : .partial
    }
}

public struct DayFrame: Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        case ordinary
        case springForward(skippedWallHour: Int)
        case fallBack(repeatedWallHour: Int, firstStart: Date, secondEnd: Date)
    }

    public static let supportedMinutes = 1380...1500

    public let start: Date
    public let end: Date
    public let lengthMinutes: Int
    public let kind: Kind

    public init(start: Date, end: Date, lengthMinutes: Int, kind: Kind = .ordinary) {
        self.start = start
        self.end = end
        self.lengthMinutes = lengthMinutes
        self.kind = kind
    }

    public var isSupported: Bool { lengthMinutes % 60 == 0 && Self.supportedMinutes.contains(lengthMinutes) }

    public static func make(date: String, timeZoneId: String) -> DayFrame? {
        guard let zone = TimeZone(identifier: timeZoneId) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = date.split(separator: "-", omittingEmptySubsequences: false).compactMap { Int($0) }
        guard date.count == 10, parts.count == 3,
              let noon = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)) else { return nil }
        let back = calendar.dateComponents([.year, .month, .day], from: noon)
        guard back.year == parts[0], back.month == parts[1], back.day == parts[2],
              let nextNoon = calendar.date(byAdding: .day, value: 1, to: noon) else { return nil }
        let start = calendar.startOfDay(for: noon)
        let end = calendar.startOfDay(for: nextNoon)
        let length = Int((end.timeIntervalSince(start) / 60).rounded())
        guard length > 0 else { return nil }
        var kind = Kind.ordinary
        if length % 60 == 0, supportedMinutes.contains(length), length != 1440 {
            var seen: [Int: Date] = [:]
            var present = Set<Int>()
            for offset in stride(from: 0, to: length, by: 60) {
                let instant = start.addingTimeInterval(TimeInterval(offset * 60))
                let wall = calendar.component(.hour, from: instant)
                present.insert(wall)
                if let first = seen[wall] {
                    kind = .fallBack(repeatedWallHour: wall, firstStart: first, secondEnd: instant.addingTimeInterval(3600))
                    break
                }
                seen[wall] = instant
            }
            if length == 1380, let missing = (0..<24).first(where: { !present.contains($0) }) { kind = .springForward(skippedWallHour: missing) }
        }
        return DayFrame(start: start, end: end, lengthMinutes: length, kind: kind)
    }
}

enum SafeMinutes {
    static let limit = 1.0e9

    static func floorMinutes(_ seconds: Double) -> Int {
        guard seconds.isFinite else { return 0 }
        return Int(max(-limit, min(limit, (seconds / 60).rounded(.down))))
    }

    static func ceilMinutes(_ seconds: Double) -> Int {
        guard seconds.isFinite else { return 0 }
        return Int(max(-limit, min(limit, (seconds / 60).rounded(.up))))
    }

    static func stableSeconds(_ seconds: Double) -> Int {
        guard seconds.isFinite else { return 0 }
        return Int(max(-1.0e15, min(1.0e15, seconds)))
    }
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
    public let booked: LayerFit
    public let busy: LayerFit

    public var windowMinutes: Int { windowEndMinutes - windowStartMinutes }

    static func make(date: String, timeZoneId: String, items: [CalendarItem], blocks: [GridBusyBlock]?) -> DayGridLayout? {
        var sources: [GridSource] = []
        for item in items {
            sources.append(GridSource(id: "item:\(item.id)", kind: .booked, sourceId: item.id, start: item.startsAt, end: item.endsAt, cancelled: item.cancelled,
                                      timeText: item.timeText, visible: item.title, accessible: "\(item.title), \(item.timeText)", pendingMove: item.pendingMove))
        }
        for block in blocks ?? [] {
            var spoken = "\(GridCopy.busy), \(block.timeText)"
            if let repeatText = block.repeatText, !repeatText.isEmpty { spoken += ", \(repeatText)" }
            sources.append(GridSource(id: "busy:\(block.id):\(SafeMinutes.stableSeconds(block.startsAt.timeIntervalSince1970))", kind: .busy, sourceId: block.id, start: block.startsAt, end: block.endsAt,
                                      cancelled: false, timeText: block.timeText, visible: GridCopy.busy, accessible: spoken))
        }
        return build(date: date, timeZoneId: timeZoneId, sources: sources, busyKnown: blocks != nil, itemCount: items.count, blockCount: blocks?.count ?? 0)
    }

    static func build(date: String, timeZoneId: String, sources: [GridSource], busyKnown: Bool, itemCount: Int, blockCount: Int) -> DayGridLayout? {
        guard let frame = DayFrame.make(date: date, timeZoneId: timeZoneId), frame.isSupported, let zone = TimeZone(identifier: timeZoneId) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let dayStart = frame.start
        let dayEnd = frame.end
        let dayLength = frame.lengthMinutes

        struct Placed {
            let source: GridSource
            let top: Int
            let height: Int
            let clippedStart: Bool
            let clippedEnd: Bool
        }
        var placed: [Placed] = []
        var bookedOutside = 0, bookedInvalid = 0, busyOutside = 0, busyInvalid = 0
        for source in sources {
            let usable = source.start.timeIntervalSince1970.isFinite && source.end.timeIntervalSince1970.isFinite && source.end > source.start
            guard usable else {
                if source.kind == .booked || source.kind == .occupied { bookedInvalid += 1 } else { busyInvalid += 1 }
                continue
            }
            let startMinute = SafeMinutes.floorMinutes(source.start.timeIntervalSince(dayStart))
            let endMinute = SafeMinutes.ceilMinutes(source.end.timeIntervalSince(dayStart))
            if endMinute <= 0 || startMinute >= dayLength {
                if source.kind == .booked || source.kind == .occupied { bookedOutside += 1 } else { busyOutside += 1 }
                continue
            }
            let top = max(startMinute, 0)
            let bottom = min(endMinute, dayLength)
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
                      timeText: pair.placed.source.timeText, visibleLabel: pair.placed.source.visible, accessibilityLabel: pair.placed.source.accessible, who: pair.placed.source.who,
                      startOffset: pair.placed.source.startOffset, endOffset: pair.placed.source.endOffset, fragment: pair.placed.source.fragment, pendingMove: pair.placed.source.pendingMove)
        }
        return DayGridLayout(date: date, timeZoneId: timeZoneId, dayStart: dayStart, dayEnd: dayEnd, dayLengthMinutes: dayLength, windowStartMinutes: windowStart,
                             windowEndMinutes: windowEnd, rows: rows, entries: entries, busyKnown: busyKnown,
                             booked: LayerFit(total: itemCount, outside: bookedOutside, invalid: bookedInvalid),
                             busy: LayerFit(total: blockCount, outside: busyOutside, invalid: busyInvalid))
    }
}
