import Foundation

public struct DayGridMetrics: Sendable, Equatable {
    public static let defaultHourHeight = 66.0
    public static let minimumEntryHeight = 22.0

    public let hourHeight: Double
    public let windowMinutes: Int
    public let rows: [GridHourRow]
    public let dayEnd: Date

    public init(layout: DayGridLayout, hourHeight: Double = DayGridMetrics.defaultHourHeight) {
        self.hourHeight = hourHeight
        self.windowMinutes = layout.windowMinutes
        self.rows = layout.rows
        self.dayEnd = layout.dayEnd
    }

    public var contentHeight: Double { Double(windowMinutes) / 60 * hourHeight }

    public static func hidesTime(heightMinutes: Int, hourHeight: Double) -> Bool {
        let points = Double(heightMinutes) / 60 * hourHeight
        return heightMinutes < 90 || points < 52
    }

    public func y(minutes: Int) -> Double { Double(minutes) / 60 * hourHeight }

    public func frame(for entry: GridEntry) -> (top: Double, height: Double) {
        (y(minutes: entry.topMinutes), max(Self.minimumEntryHeight, y(minutes: entry.heightMinutes)))
    }

    public func rowIndex(atY value: Double) -> Int? {
        guard value.isFinite, value >= 0, value < contentHeight, !rows.isEmpty else { return nil }
        let index = Int(value / hourHeight)
        return index < rows.count ? index : nil
    }

    public func slot(atRow index: Int) -> (start: Date, end: Date)? {
        guard rows.indices.contains(index) else { return nil }
        let start = rows[index].start
        let next = index + 1 < rows.count ? rows[index + 1].start : min(start.addingTimeInterval(3600), dayEnd)
        guard next > start else { return nil }
        return (start, next)
    }

    public func slotTop(atRow index: Int) -> Double { Double(index) * hourHeight }

    public func anchorRow(entries: [GridEntry], now: Date, isToday: Bool) -> Int? {
        guard !rows.isEmpty else { return nil }
        let first = entries.map(\.start).min()
        let target: Date
        switch (isToday, first) {
        case (true, _): target = now
        case (false, let first?): target = first
        case (false, nil): return nil
        }
        return rows.lastIndex { $0.start <= target } ?? 0
    }

    public func emptySlots(entries: [GridEntry], now: Date, timeZoneId: String) -> [GridTarget] {
        var targets: [GridTarget] = []
        let cutoff = GridLiveness.cutoff(after: now, timeZoneId: timeZoneId)
        for index in rows.indices {
            guard let slot = slot(atRow: index), slot.start >= cutoff else { continue }
            let covered = entries.contains { $0.start < slot.end && $0.end > slot.start }
            if !covered { targets.append(GridTarget(kind: .empty, id: nil, start: slot.start, end: slot.end)) }
        }
        return targets
    }
}
