import Foundation

public enum AvailabilityInstantChoices {
    public static let stepSeconds: TimeInterval = 300

    public static func options(frame: DayFrame, including current: Date?, includesDayEnd: Bool) -> [Date] {
        var instants: [Date] = []
        var cursor = frame.start
        while cursor < frame.end {
            instants.append(cursor)
            cursor = cursor.addingTimeInterval(stepSeconds)
        }
        if includesDayEnd { instants.append(frame.end) }
        if let current, !instants.contains(current), current >= frame.start, current <= frame.end { instants.append(current) }
        return instants.sorted()
    }

    public static func defaultEnd(start: Date, minutes: Int?, dayEnd: Date) -> Date {
        let length = TimeInterval((minutes ?? 60) * 60)
        return min(start.addingTimeInterval(length), dayEnd)
    }
}
