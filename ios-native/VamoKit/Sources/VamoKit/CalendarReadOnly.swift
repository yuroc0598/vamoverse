import Foundation

extension DayGridLayout {
    public static func agenda(date: String, timeZoneId: String, items: [CalendarListItem]) -> DayGridLayout? {
        guard let frame = DayFrame.make(date: date, timeZoneId: timeZoneId), frame.isSupported else { return nil }
        let labels = RepeatedHourLabels(identifier: timeZoneId)
        let inDay = items.filter { $0.endsAt > frame.start && $0.startsAt < frame.end }
        let sources = inDay.map { item -> GridSource in
            let time = labels?.range(from: item.startsAt, to: item.endsAt)
                ?? "\(VamoFormat.time(item.startsAt, timeZone: timeZoneId)) – \(VamoFormat.time(item.endsAt, timeZone: timeZoneId))"
            return GridSource(id: "item:\(item.id)", kind: .booked, sourceId: item.id, start: item.startsAt, end: item.endsAt, cancelled: item.isCancelled,
                              timeText: time, visible: item.title, accessible: "\(item.title), \(time)", who: item.who, pendingMove: item.pendingMove)
        }
        return build(date: date, timeZoneId: timeZoneId, sources: sources, busyKnown: false, itemCount: inDay.count, blockCount: 0)
    }
}

public struct AgendaWeekDay: Sendable, Equatable, Identifiable {
    public let date: String
    public let layout: DayGridLayout?
    public let isToday: Bool
    public var id: String { date }
}

public struct AgendaWeekModel: Sendable, Equatable {
    public let days: [AgendaWeekDay]
    public let windowStartMinutes: Int
    public let windowEndMinutes: Int
    public let hasItems: Bool

    public var windowMinutes: Int { max(0, windowEndMinutes - windowStartMinutes) }
}

public enum CalendarReadOnlyCopy {
    public static let nothingOnDay = "Nothing on this day."
    public static let nothingThisWeek = "Nothing this week."
}

public enum AgendaWeek {
    public static func start(of date: String) -> String? {
        guard let weekday = CalendarAgenda.weekday(date) else { return nil }
        return CivilDate.add(date, days: -weekday)
    }

    public static func dates(of date: String) -> [String] {
        guard let first = start(of: date) else { return [] }
        return (0..<7).compactMap { CivilDate.add(first, days: $0) }
    }

    public static func input(date: String, zone: String) -> CalendarListInput? {
        let week = dates(of: date)
        guard let from = week.first, let to = week.last else { return nil }
        return CalendarListInput(from: from, to: to, timezone: zone)
    }

    public static func title(of date: String) -> String {
        let week = dates(of: date)
        guard let first = week.first, let last = week.last else { return date }
        return "\(shortLabel(first)) – \(shortLabel(last))"
    }

    public static func shortLabel(_ date: String) -> String {
        let text = CalendarAgenda.label(date)
        guard let comma = text.firstIndex(of: ",") else { return text }
        return String(text[text.index(comma, offsetBy: 2)...])
    }

    public static func model(date: String, zone: String, today: String, items: [CalendarListItem]) -> AgendaWeekModel {
        let columns = dates(of: date).map { day in
            AgendaWeekDay(date: day, layout: DayGridLayout.agenda(date: day, timeZoneId: zone, items: items), isToday: day == today)
        }
        let layouts = columns.compactMap(\.layout)
        let hasItems = layouts.contains { !$0.entries.isEmpty }
        let start = layouts.map(\.windowStartMinutes).min() ?? 0
        let end = layouts.map(\.windowEndMinutes).max() ?? 0
        return AgendaWeekModel(days: columns, windowStartMinutes: start, windowEndMinutes: end, hasItems: hasItems)
    }

    public static func marks(on date: String, in items: [CalendarListItem]) -> Int {
        Set(items.filter { $0.date == date && !$0.isCancelled }.map { CalendarAgenda.slot($0.whose.color) }).count
    }
}
