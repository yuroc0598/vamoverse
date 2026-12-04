import Foundation
@testable import VamoKit

enum CalendarTestData {
    static let zoneId = "America/Los_Angeles"

    static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: zoneId)!
        return c
    }

    static func at(_ date: String, _ hour: Int, _ minute: Int = 0) -> Date {
        let p = date.split(separator: "-").compactMap { Int($0) }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: hour, minute: minute))!
    }

    static func utc(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    static func iso(_ instant: Date) -> String { instant.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }

    static func item(_ id: String, _ start: Date, _ end: Date, title: String = "Private lesson", cancelled: Bool = false, timeText: String = "10 – 11 AM") throws -> CalendarItem {
        let json: [String: Any] = ["id": id, "kind": "lesson", "kindLabel": "Lesson", "title": title, "startsAt": iso(start), "endsAt": iso(end), "timeText": timeText,
                                   "alerts": [String](), "open": false, "cancelled": cancelled, "link": [String: String]()]
        return try VamoJSON.decoder().decode(CalendarItem.self, from: JSONSerialization.data(withJSONObject: json))
    }

    static func block(_ id: String, _ start: Date, _ end: Date, note: String? = nil, weekly: Bool = false, timeText: String = "4 – 5 PM") throws -> CalendarBlock {
        let json: [String: Any] = ["id": id, "title": note ?? "Blocked", "note": note as Any? ?? NSNull(), "startsAt": iso(start), "endsAt": iso(end), "timeText": timeText,
                                   "weekly": weekly, "repeatText": weekly ? "Every week" : NSNull()]
        return try VamoJSON.decoder().decode(CalendarBlock.self, from: JSONSerialization.data(withJSONObject: json))
    }

    static func days(_ date: String, items: [CalendarItem], blocks: [CalendarBlock]?, timezone: String = zoneId, includeDay: Bool = true) throws -> CalendarDays {
        func object(_ item: CalendarItem) -> [String: Any] {
            ["id": item.id, "kind": item.kind, "kindLabel": item.kindLabel, "title": item.title, "startsAt": iso(item.startsAt), "endsAt": iso(item.endsAt), 
             "timeText": item.timeText, "alerts": item.alerts, "open": item.open, "cancelled": item.cancelled, "link": [String: String]()]
        }
        var day: [String: Any] = ["date": date, "title": "Day", "isToday": false, "canAdd": false, "addStart": NSNull(), "emptyText": "Free", "items": items.map(object)]
        if let blocks {
            day["blocks"] = blocks.map { b -> [String: Any] in
                ["id": b.id, "title": b.title, "note": b.note as Any? ?? NSNull(), "startsAt": iso(b.startsAt), "endsAt": iso(b.endsAt), "timeText": b.timeText, "weekly": b.weekly, "repeatText": b.repeatText as Any? ?? NSNull()]
            }
        }
        let root: [String: Any] = ["timezone": timezone, "today": date, "title": "Week", "days": includeDay ? [day] : [[String: Any]]()]
        return try VamoJSON.decoder().decode(CalendarDays.self, from: JSONSerialization.data(withJSONObject: root))
    }
}
