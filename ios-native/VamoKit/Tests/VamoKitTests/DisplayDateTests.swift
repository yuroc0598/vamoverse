import Foundation
import Testing
@testable import VamoKit

struct DisplayDateTests {
    private static let la = TimeZone(identifier: "America/Los_Angeles")!
    private let calendar = ChatMessageTime.calendar(DisplayDateTests.la)

    private func date(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso)! }

    @Test func displayDateRendersWeekdayComma() {
        let now = date("2026-12-12T20:00:00Z")
        #expect(UpdateRuns.displayDate("Nov 30", now: now, calendar: calendar) == "Mon, Nov 30")
        #expect(UpdateRuns.displayDate("Dec 2", now: now, calendar: calendar) == "Wed, Dec 2")
        #expect(UpdateRuns.displayDate("Jan 5", now: now, calendar: calendar) == "Mon, Jan 5")
    }

    @Test func displayDateRollsBackAYearForFutureMonthDays() {
        let now = date("2026-01-05T18:00:00Z")
        #expect(UpdateRuns.displayYmd("Dec 20", now: now, calendar: calendar) == "2025-12-20")
        #expect(UpdateRuns.displayDate("Dec 20", now: now, calendar: calendar) == "Sat, Dec 20")
        #expect(UpdateRuns.displayYmd("Nov 30", now: date("2026-12-12T20:00:00Z"), calendar: calendar) == "2026-11-30")
    }

    @Test func displayDateKeepsUnparseableTextVerbatim() {
        let now = date("2026-12-12T20:00:00Z")
        #expect(UpdateRuns.displayDate("Nov", now: now, calendar: calendar) == "Nov")
        #expect(UpdateRuns.displayDate("", now: now, calendar: calendar) == "")
        #expect(UpdateRuns.displayDate("Nov 32", now: now, calendar: calendar) == "Nov 32")
        #expect(UpdateRuns.displayDate("Foo 3", now: now, calendar: calendar) == "Foo 3")
        #expect(UpdateRuns.displayYmd("Nov 30 2026", now: now, calendar: calendar) == nil)
    }
}
