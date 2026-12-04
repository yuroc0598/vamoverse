import Foundation
import Testing
@testable import VamoKit

struct CivilDateTests {
    @Test func addingDaysCrossesMonthsYearsAndLeapDaysExactly() {
        #expect(CivilDate.add("2026-12-07", days: 0) == "2026-12-07")
        #expect(CivilDate.add("2026-12-07", days: 6) == "2026-12-13")
        #expect(CivilDate.add("2026-12-29", days: 3) == "2027-01-01")
        #expect(CivilDate.add("2026-02-27", days: 2) == "2026-03-01")
        #expect(CivilDate.add("2028-02-27", days: 2) == "2028-02-29")
        #expect(CivilDate.add("2028-02-28", days: 2) == "2028-03-01")
        #expect(CivilDate.add("2026-03-01", days: -1) == "2026-02-28")
        #expect(CivilDate.add("2000-03-01", days: -1) == "2000-02-29")
        #expect(CivilDate.add("2100-03-01", days: -1) == "2100-02-28")
        #expect(CivilDate.add("2026-12-07", days: -365) == "2025-12-07")
        #expect(CivilDate.add("2026-12-07", days: 1461) == "2030-12-07")
        #expect(CivilDate.add("9999-12-31", days: 1) == nil && CivilDate.add("0001-01-01", days: -1) == nil)
    }

    @Test func invalidDatesAreRejectedNeverRolledOver() {
        for bad in ["2026-02-30", "2026-13-01", "2026-00-10", "2026-12-32", "2026-1-07", "26-12-07", "2026/12/07", "2026-12-07T", "", " 2026-12-07", "2026-12-0７", "2100-02-29", "2026-04-31"] {
            #expect(CivilDate.parse(bad) == nil && CivilDate.add(bad, days: 1) == nil && CivilDate.week(from: bad) == nil, "\(bad)")
        }
        #expect(CivilDate.parse("2028-02-29") != nil)
    }

    @Test func aWeekIsSevenConsecutiveDatesIncludingDaylightSavingWeeks() {
        #expect(CivilDate.week(from: "2026-12-06") == ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"])
        #expect(CivilDate.week(from: "2026-03-08")?.last == "2026-03-14")
        #expect(CivilDate.week(from: "2026-10-28") == ["2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"])
        #expect(CivilDate.week(from: "2026-12-28") == ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"])
        #expect(CivilDate.week(from: "9999-12-30") == nil)
    }

    @Test func theDayFrameKindNamesTheSkippedAndTheRepeatedHour() throws {
        let zone = "America/Los_Angeles"
        let spring = try #require(DayFrame.make(date: "2026-03-08", timeZoneId: zone))
        #expect(spring.kind == .springForward(skippedWallHour: 2) && spring.lengthMinutes == 1380)
        let fall = try #require(DayFrame.make(date: "2026-11-01", timeZoneId: zone))
        guard case .fallBack(let hour, let first, let end) = fall.kind else { Issue.record("expected fall back"); return }
        #expect(hour == 1 && first == VamoJSON.parseDate("2026-11-01T08:00:00.000Z") && end == VamoJSON.parseDate("2026-11-01T10:00:00.000Z"))
        let ordinary = try #require(DayFrame.make(date: "2026-12-07", timeZoneId: zone))
        #expect(ordinary.kind == .ordinary)
        let london = try #require(DayFrame.make(date: "2026-10-25", timeZoneId: "Europe/London"))
        guard case .fallBack(let londonHour, _, _) = london.kind else { Issue.record("expected London fall back"); return }
        #expect(londonHour == 1 && london.lengthMinutes == 1500)
        let lordHowe = try #require(DayFrame.make(date: "2026-10-04", timeZoneId: "Australia/Lord_Howe"))
        #expect(lordHowe.kind == .ordinary && !lordHowe.isSupported)
        let manual = DayFrame(start: Date(), end: Date(), lengthMinutes: 1440)
        #expect(manual.kind == .ordinary)
    }
}
