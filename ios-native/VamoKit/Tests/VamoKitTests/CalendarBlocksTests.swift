import Foundation
import Testing
@testable import VamoKit

struct CalendarBlocksTests {
    private func recorded(_ file: String) throws -> CalendarDays {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)")
        return try FixtureTests.decode(fixture.data, as: CalendarDays.self)
    }

    private func derived(_ file: String, dayIndex: Int = 0, blocks: Any?, drop: Bool = false) throws -> CalendarDays {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)")
        let parsed = try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any]
        var data = try #require(parsed)
        let list = data["days"] as? [[String: Any]]
        var days = try #require(list)
        if drop { days[dayIndex].removeValue(forKey: "blocks") } else if let blocks { days[dayIndex]["blocks"] = blocks }
        data["days"] = days
        return try FixtureTests.decode(try JSONSerialization.data(withJSONObject: data), as: CalendarDays.self)
    }

    private func block(_ id: String, note: String? = nil, weekly: Bool = false, start: String = "2026-12-04T00:00:00.000Z", end: String = "2026-12-04T01:00:00.000Z", timeText: String = "4 – 5 PM") -> [String: Any] {
        ["id": id, "title": note ?? "Blocked", "note": note as Any? ?? NSNull(), "startsAt": start, "endsAt": end, "timeText": timeText, "weekly": weekly, "repeatText": weekly ? "Every week" : NSNull()]
    }

    private let files = ["calendar.days.coach.json", "calendar.days.coach.week.json", "calendar.days.hitter.json", "calendar.days.hitter.week.json"]

    @Test func everyRecordedCalendarDaysPayloadCarriesTheBlocksKeyWithNoBlocksAndDecodesItAsKnownEmpty() throws {
        for file in files {
            let calendar = try recorded(file)
            #expect(!calendar.days.isEmpty, "\(file)")
            for day in calendar.days { #expect(day.blocks == [], "\(file) \(day.date)") }
        }
    }

    @Test func derivedBusyBlocksBuiltFromTheServerSourceShapeDecodeWithEveryFieldInServerOrder() throws {
        let once = block("blk_1", note: "Dentist")
        let weekly = block("blk_2", weekly: true, start: "2026-12-04T22:00:00.000Z", end: "2026-12-04T23:30:00.000Z", timeText: "2 – 3:30 PM")
        let calendar = try derived("calendar.days.coach.json", blocks: [once, weekly])
        let original = try recorded("calendar.days.coach.json")
        let day = calendar.days[0]
        #expect(day.blocks?.map(\.id) == ["blk_1", "blk_2"])
        let first = try #require(day.blocks?.first)
        #expect(first.title == "Dentist" && first.note == "Dentist" && !first.weekly && first.repeatText == nil && first.timeText == "4 – 5 PM")
        #expect(first.startsAt == VamoJSON.parseDate("2026-12-04T00:00:00.000Z") && first.endsAt == VamoJSON.parseDate("2026-12-04T01:00:00.000Z"))
        let second = try #require(day.blocks?.last)
        #expect(second.title == "Blocked" && second.note == nil && second.weekly && second.repeatText == "Every week" && second.timeText == "2 – 3:30 PM")
        #expect(second.endsAt.timeIntervalSince(second.startsAt) == 90 * 60)
        #expect(calendar.days.dropFirst().map(\.blocks) == original.days.dropFirst().map(\.blocks))
        #expect(day.items == original.days[0].items && day.date == original.days[0].date && day.title == original.days[0].title && day.canAdd == original.days[0].canAdd && day.addStart == original.days[0].addStart && day.emptyText == original.days[0].emptyText)
        #expect(calendar.timezone == original.timezone && calendar.today == original.today && calendar.title == original.title)
    }

    @Test func aMissingNullOrMalformedBlocksValueIsUnknownNotNoneAndNeverFailsTheDayOrHidesBookings() throws {
        let original = try recorded("calendar.days.coach.json")
        let missing = try derived("calendar.days.coach.json", blocks: nil, drop: true)
        #expect(missing.days[0].blocks == nil && missing.days[0].items == original.days[0].items && missing.days.count == original.days.count)
        let malformed: [(String, Any)] = [
            ("null", NSNull()), ("string", "none"), ("number", 3), ("object", ["id": "blk_1"]),
            ("element is a string", ["blk_1"]), ("element without id", [["title": "Blocked", "note": NSNull(), "startsAt": "2026-12-04T00:00:00.000Z", "endsAt": "2026-12-04T01:00:00.000Z", "timeText": "4 – 5 PM", "weekly": false, "repeatText": NSNull()]]),
            ("element without timeText", [["id": "blk_1", "title": "Blocked", "note": NSNull(), "startsAt": "2026-12-04T00:00:00.000Z", "endsAt": "2026-12-04T01:00:00.000Z", "weekly": false, "repeatText": NSNull()]]),
            ("weekly is a string", [["id": "blk_1", "title": "Blocked", "note": NSNull(), "startsAt": "2026-12-04T00:00:00.000Z", "endsAt": "2026-12-04T01:00:00.000Z", "timeText": "4 – 5 PM", "weekly": "yes", "repeatText": NSNull()]]),
            ("bad date", [["id": "blk_1", "title": "Blocked", "note": NSNull(), "startsAt": "yesterday", "endsAt": "2026-12-04T01:00:00.000Z", "timeText": "4 – 5 PM", "weekly": false, "repeatText": NSNull()]]),
        ]
        for (label, value) in malformed {
            let calendar = try derived("calendar.days.coach.json", blocks: value)
            #expect(calendar.days[0].blocks == nil, "\(label)")
            #expect(calendar.days[0].items == original.days[0].items && calendar.days.count == original.days.count, "\(label)")
        }
        let partlyBad = try derived("calendar.days.coach.json", blocks: [block("blk_1"), ["id": 7]])
        #expect(partlyBad.days[0].blocks == nil)
        let empty = try derived("calendar.days.coach.json", blocks: [Any]())
        #expect(empty.days[0].blocks == [])
    }

    @Test func extraBlockKeysAreIgnoredAndOptionalNoteAndRepeatTextMayBeAbsentButNeverGuessed() throws {
        var extra = block("blk_9", note: "Court repair", weekly: true)
        extra["future"] = ["x": 1]
        var sparse = block("blk_10")
        sparse.removeValue(forKey: "note")
        sparse.removeValue(forKey: "repeatText")
        let calendar = try derived("calendar.days.hitter.json", blocks: [extra, sparse])
        let blocks = try #require(calendar.days[0].blocks)
        #expect(blocks.map(\.id) == ["blk_9", "blk_10"] && blocks[0].note == "Court repair" && blocks[0].repeatText == "Every week")
        #expect(blocks[1].note == nil && blocks[1].repeatText == nil && blocks[1].title == "Blocked" && !blocks[1].weekly)
    }

    private static let appFolder: String? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return path }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CoachCalendar.swift").path) ? candidate.path : nil
    }()

    @Test(.enabled(if: CalendarBlocksTests.appFolder != nil))
    func theCurrentCalendarScreensDoNotReadBlocksSoNothingChangesOnScreen() throws {
        let root = try #require(Self.appFolder)
        for file in ["CoachCalendar.swift", "CalendarScreen.swift", "CoachSetup.swift", "Navigator.swift"] {
            let source = try String(contentsOfFile: root + "/" + file, encoding: .utf8)
            #expect(!source.contains(".blocks") && !source.contains("CalendarBlock"), "\(file)")
        }
    }
}
