import Foundation
@testable import VamoKit

enum AvailabilityPayloads {
    typealias JSON = [String: Any]
    static let zone = "America/Los_Angeles"

    static func at(_ date: String, _ hour: Int, _ minute: Int = 0, zone zoneId: String = zone) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zoneId)!
        let p = date.split(separator: "-").compactMap { Int($0) }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: hour, minute: minute))!
    }

    static func iso(_ instant: Date) -> String { instant.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }

    static func weekday(_ date: String) -> Int {
        let c = CivilDate.parse(date)!
        return ((StrictInstant.daysFromCivil(year: c.year, month: c.month, day: c.day) % 7) + 11) % 7
    }

    static func frame(_ date: String, zone zoneId: String = zone) -> DayFrame { DayFrame.make(date: date, timeZoneId: zoneId)! }

    static func fragment(_ id: String, _ start: Date, _ end: Date, startTime: String = "10:00", endTime: String = "11:00", startOffset: String? = nil, endOffset: String? = nil, clipped: Bool = false, bookable: Bool = true) -> JSON {
        ["fragmentId": id, "startsAt": iso(start), "endsAt": iso(end), "startTime": startTime, "endTime": endTime, "startOffset": startOffset as Any? ?? NSNull(),
         "endOffset": endOffset as Any? ?? NSNull(), "clipped": clipped, "bookable": bookable]
    }

    static func occurrence(_ key: String, ruleRef: String = "r:1", recurrence: String = "weekly", source: (Date, Date), fragments: [JSON], court: JSON? = nil) -> JSON {
        ["key": key, "ruleRef": ruleRef, "recurrence": recurrence, "collapsed": false,
         "source": ["startsAt": iso(source.0), "endsAt": iso(source.1), "startTime": "10:00", "endTime": "12:00", "startOffset": NSNull(), "endOffset": NSNull()] as JSON,
         "court": court ?? ["intent": "default", "state": "resolved", "id": "crt_1", "name": "Fremont"] as JSON, "fragments": fragments]
    }

    static func busy(_ id: String, _ start: Date, _ end: Date, day: DayFrame, weekly: Bool = false, startOffset: String? = nil, endOffset: String? = nil) -> JSON {
        ["id": id, "label": "Busy", "weekly": weekly, "startsAt": iso(start), "endsAt": iso(end), "startsBeforeDay": start < day.start, "endsAfterDay": end > day.end,
         "startOffset": startOffset as Any? ?? NSNull(), "endOffset": endOffset as Any? ?? NSNull()]
    }

    static func occupied(_ start: Date, _ end: Date, day: DayFrame, startOffset: String? = nil, endOffset: String? = nil) -> JSON {
        ["startsAt": iso(start), "endsAt": iso(end), "startsBeforeDay": start < day.start, "endsAfterDay": end > day.end,
         "startOffset": startOffset as Any? ?? NSNull(), "endOffset": endOffset as Any? ?? NSNull()]
    }

    static func day(_ date: String, zone zoneId: String = zone, state: String = "known", because: String? = nil, occurrences: [JSON] = [], busy: [JSON] = [], occupied: [JSON] = []) -> JSON {
        let f = frame(date, zone: zoneId)
        var json: JSON = ["date": date, "weekday": weekday(date), "past": false, "state": state, "unknownBecause": because as Any? ?? NSNull(), "startsAt": iso(f.start), "endsAt": iso(f.end), "writable": false]
        if state == "known" { json["occurrences"] = occurrences; json["busy"] = busy; json["occupied"] = occupied }
        return json
    }

    static func read(days: [JSON], zone zoneId: String = zone, edit: ((inout JSON) -> Void)? = nil) -> JSON {
        var json: JSON = [
            "timezone": zoneId, "asOf": "2026-12-03T20:15:00.000Z", "revision": 7, "role": "private", "prerequisite": NSNull(),
            "minimum": ["role": "private", "minutes": 60, "privateMinutes": 60, "hittingMinutes": NSNull()] as JSON, "gapMinutes": 15,
            "courts": ["state": "known", "orderedBy": "name", "list": [["id": "crt_1", "name": "Fremont"], ["id": "crt_2", "name": "Mission"]]] as JSON,
            "capabilities": ["create": ["allowed": false, "blockedBy": [String]()], "edit": ["allowed": false, "blockedBy": [String]()], "remove": ["allowed": false, "blockedBy": [String]()]] as JSON,
            "days": days,
        ]
        edit?(&json)
        return json
    }

    static func decode(_ json: JSON) throws -> AvailabilityRead {
        try VamoJSON.decoder().decode(AvailabilityRead.self, from: JSONSerialization.data(withJSONObject: json))
    }
}
