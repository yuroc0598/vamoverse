import Foundation

public struct ChosenDay: Equatable, Sendable {
    public let day: String
    public let status: String

    public init(_ chosen: EventDayView, timeZone: String) {
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US")
        date.timeZone = TimeZone(identifier: timeZone) ?? .current
        date.dateFormat = "E, MMM d"
        let hours = VamoFormat.hourRange(start: chosen.startsAt, end: chosen.endsAt, timeZone: timeZone)
        day = date.string(from: chosen.startsAt)
        status = chosen.status == "cancelled"
            ? ["Cancelled", chosen.sessionLabel == nil ? nil : hours, chosen.cancelReason].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
            : hours
    }

    public init?(id: String?, in days: [EventDayView], timeZone: String) {
        guard let id, let chosen = days.first(where: { $0.id == id }) else { return nil }
        self.init(chosen, timeZone: timeZone)
    }
}
