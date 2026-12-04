import Foundation
import Testing
@testable import VamoKit

struct CalendarReadOnlyTests {
    private static let ny = "America/New_York"

    private static func instant(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    private static let link = try! VamoJSON.decoder().decode(
        CalendarListLink.self, from: Data(#"{"sessionId":"ses_1","eventId":null,"dayId":null,"bookingId":"bk_1","registrationId":null}"#.utf8))

    private static func item(_ id: String, date: String, from: String, to: String, color: Int = 1, status: String? = nil, zone: String = ny) -> CalendarListItem {
        CalendarListItem(id: id, kind: "lesson", startsAt: instant(from), endsAt: instant(to), timezone: zone, date: date, title: "Lesson \(id)",
                         whose: CalendarWhose(key: "me", label: "me", color: color), status: status.map { CalendarTag(key: $0, label: $0) }, link: link)
    }

    @Test func theWeekStartsOnSundayAndCrossesTheYearEnd() {
        #expect(AgendaWeek.start(of: "2026-12-04") == "2026-11-29")
        #expect(AgendaWeek.start(of: "2026-11-29") == "2026-11-29")
        #expect(AgendaWeek.dates(of: "2027-01-01") == ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"])
        #expect(AgendaWeek.dates(of: "not a date").isEmpty)
        #expect(AgendaWeek.title(of: "2026-12-04") == "Nov 29 – Dec 5")
    }

    @Test func theWeekInputCoversExactlySevenDaysInTheViewersZone() throws {
        let input = try #require(AgendaWeek.input(date: "2026-12-04", zone: Self.ny))
        #expect(input.from == "2026-11-29")
        #expect(input.to == "2026-12-05")
        #expect(input.timezone == Self.ny)
    }

    @Test func anItemIsPlacedByItsWallClockMinutesInTheViewersZone() throws {
        let day = try #require(DayGridLayout.agenda(date: "2026-12-06", timeZoneId: Self.ny, items: [Self.item("a", date: "2026-12-06", from: "2026-12-06T22:00:00.000Z", to: "2026-12-06T23:00:00.000Z")]))
        let entry = try #require(day.entries.first)
        #expect(day.windowStartMinutes + entry.topMinutes == 17 * 60)
        #expect(entry.heightMinutes == 60)
        #expect(entry.sourceId == "a")
        #expect(!entry.cancelled)
        #expect(day.busyKnown == false)
    }

    @Test func theRepeatedHourOnAFallBackDayKeepsEachPassAndNamesItsOffset() throws {
        let first = Self.item("one", date: "2026-11-01", from: "2026-11-01T05:30:00.000Z", to: "2026-11-01T06:00:00.000Z")
        let second = Self.item("two", date: "2026-11-01", from: "2026-11-01T06:30:00.000Z", to: "2026-11-01T07:00:00.000Z")
        let day = try #require(DayGridLayout.agenda(date: "2026-11-01", timeZoneId: Self.ny, items: [first, second]))
        #expect(day.dayLengthMinutes == 1500)
        let tops = day.entries.sorted { $0.topMinutes < $1.topMinutes }.map { day.windowStartMinutes + $0.topMinutes }
        #expect(tops == [90, 150])
        #expect(day.entries.allSatisfy { $0.timeText.contains("GMT") })
    }

    @Test func anItemCrossingMidnightIsOnBothDaysAndAnItemOutsideTheDayIsNot() throws {
        let night = Self.item("night", date: "2026-12-06", from: "2026-12-07T04:30:00.000Z", to: "2026-12-07T05:30:00.000Z")
        let elsewhere = Self.item("else", date: "2026-12-09", from: "2026-12-09T22:00:00.000Z", to: "2026-12-09T23:00:00.000Z")
        let sixth = try #require(DayGridLayout.agenda(date: "2026-12-06", timeZoneId: Self.ny, items: [night, elsewhere]))
        let seventh = try #require(DayGridLayout.agenda(date: "2026-12-07", timeZoneId: Self.ny, items: [night, elsewhere]))
        #expect(sixth.entries.map(\.sourceId) == ["night"])
        #expect(seventh.entries.map(\.sourceId) == ["night"])
        #expect(sixth.entries.first?.clippedEnd == true && sixth.entries.first?.clippedStart == false)
        #expect(seventh.entries.first?.clippedStart == true && seventh.entries.first?.clippedEnd == false)
    }

    @Test func aCancelledItemIsDrawnStruckAndAnUnknownZoneHasNoGrid() throws {
        let gone = Self.item("gone", date: "2026-12-06", from: "2026-12-06T22:00:00.000Z", to: "2026-12-06T23:00:00.000Z", status: "cancelled")
        let day = try #require(DayGridLayout.agenda(date: "2026-12-06", timeZoneId: Self.ny, items: [gone]))
        #expect(day.entries.first?.cancelled == true)
        #expect(DayGridLayout.agenda(date: "2026-12-06", timeZoneId: "Not/AZone", items: [gone]) == nil)
        #expect(DayGridLayout.agenda(date: "2026-13-40", timeZoneId: Self.ny, items: [gone]) == nil)
    }

    @Test func theWeekSharesOneWindowAndReportsWhetherAnythingIsInIt() {
        let early = Self.item("early", date: "2026-12-06", from: "2026-12-06T12:00:00.000Z", to: "2026-12-06T13:00:00.000Z")
        let late = Self.item("late", date: "2026-12-08", from: "2026-12-09T02:00:00.000Z", to: "2026-12-09T03:30:00.000Z")
        let busy = AgendaWeek.model(date: "2026-12-06", zone: Self.ny, today: "2026-12-04", items: [early, late])
        #expect(busy.days.count == 7)
        #expect(busy.hasItems)
        #expect(busy.windowStartMinutes <= 7 * 60)
        #expect(busy.windowEndMinutes >= 22 * 60)
        let quiet = AgendaWeek.model(date: "2026-12-06", zone: Self.ny, today: "2026-12-06", items: [])
        #expect(!quiet.hasItems)
        #expect(quiet.days.first { $0.isToday }?.date == "2026-12-06")
    }

    @Test func aDayMarkCountsEachColourOnceAndIgnoresCancelled() {
        let a = Self.item("a", date: "2026-12-06", from: "2026-12-06T22:00:00.000Z", to: "2026-12-06T23:00:00.000Z", color: 1)
        let b = Self.item("b", date: "2026-12-06", from: "2026-12-06T23:00:00.000Z", to: "2026-12-07T00:00:00.000Z", color: 1)
        let c = Self.item("c", date: "2026-12-06", from: "2026-12-06T20:00:00.000Z", to: "2026-12-06T21:00:00.000Z", color: 0)
        let x = Self.item("x", date: "2026-12-06", from: "2026-12-06T18:00:00.000Z", to: "2026-12-06T19:00:00.000Z", color: 3, status: "cancelled")
        #expect(AgendaWeek.marks(on: "2026-12-06", in: [a, b, c, x]) == 2)
        #expect(AgendaWeek.marks(on: "2026-12-07", in: [a, b, c, x]) == 0)
    }
}
