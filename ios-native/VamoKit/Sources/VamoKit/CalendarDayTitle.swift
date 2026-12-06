import Foundation

public enum CalendarDayTitle {
    public static func resolve(date: String, loadedTitle: String?, loadedToday: String?, navToday: String?,
                               zone: String?, deviceZone: String, now: Date) -> String {
        if let loadedTitle { return loadedTitle }
        let today = loadedToday
            ?? zone.flatMap { CalendarAgenda.today(zone: $0, now: now) }
            ?? navToday
            ?? CalendarAgenda.today(zone: deviceZone, now: now)
        guard let today else { return CalendarAgenda.label(date) }
        return CalendarAgenda.title(date, today: today)
    }
}
