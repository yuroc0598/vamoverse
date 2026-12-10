import Foundation
import Testing
@testable import VamoKit

struct FormDateValueTests {
    private let gmt = TimeZone(secondsFromGMT: 0)!
    private let posix = Locale(identifier: "en_US_POSIX")

    private func instant(month: Int, day: Int, hour: Int, minute: Int) -> Date {
        var parts = DateComponents()
        parts.calendar = Calendar(identifier: .gregorian)
        parts.timeZone = gmt
        parts.year = 2026
        parts.month = month
        parts.day = day
        parts.hour = hour
        parts.minute = minute
        return parts.date!
    }

    @Test func dateOnlyRendersWeekdayMonthDay() {
        #expect(FormDateValue.text(instant(month: 12, day: 7, hour: 15, minute: 30), timeZone: gmt, locale: posix) == "Mon, Dec 7")
    }

    @Test func timeOnlyRendersTwelveHourClock() {
        #expect(FormDateValue.text(instant(month: 12, day: 7, hour: 15, minute: 30), showsDate: false, showsTime: true, timeZone: gmt, locale: posix) == "3:30 PM")
    }

    @Test func dateAndTimeJoinWithASpace() {
        #expect(FormDateValue.text(instant(month: 1, day: 5, hour: 9, minute: 5), showsDate: true, showsTime: true, timeZone: gmt, locale: posix) == "Mon, Jan 5 9:05 AM")
    }

    @Test func midnightIsTwelveAMAndNoonIsTwelvePM() {
        #expect(FormDateValue.text(instant(month: 12, day: 7, hour: 0, minute: 5), showsDate: false, showsTime: true, timeZone: gmt, locale: posix) == "12:05 AM")
        #expect(FormDateValue.text(instant(month: 12, day: 7, hour: 12, minute: 0), showsDate: false, showsTime: true, timeZone: gmt, locale: posix) == "12:00 PM")
    }
}
