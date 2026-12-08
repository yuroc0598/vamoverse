import Foundation

public enum CoachCalendarAnchor {
    public static func dayTarget(fromWeekOf date: String, today: String) -> String {
        guard let start = AgendaWeek.start(of: date), let end = CivilDate.add(start, days: 6) else { return date }
        return today >= start && today <= end ? today : start
    }

    public static func target(from: CalendarViewTab, to: CalendarViewTab, current: String, today: String) -> String {
        from == .week && to == .day ? dayTarget(fromWeekOf: current, today: today) : current
    }
}

public enum CalendarAvailableLook {
    public static let fill = EmeraldPearl.white
    public static let line = EmeraldPearl.sage
    public static let ink = EmeraldPearl.readable
    public static let lineWidth = 1.0
    public static let dash = [5.0, 3.0]
}
