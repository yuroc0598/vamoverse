import Foundation
import Testing
@testable import VamoKit

struct FormDateTimeRowTests {
    private let posix = Locale(identifier: "en_US_POSIX")
    private let la = TimeZone(identifier: "America/Los_Angeles")!
    private let tokyo = TimeZone(identifier: "Asia/Tokyo")!
    private let honolulu = TimeZone(identifier: "Pacific/Honolulu")!
    private let london = TimeZone(identifier: "Europe/London")!

    private func calendar(_ zone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = posix
        calendar.firstWeekday = 1
        calendar.timeZone = zone
        return calendar
    }

    private func instant(_ zone: TimeZone, _ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int) -> Date {
        calendar(zone).date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))!
    }

    private func selectedDay(_ date: Date, _ zone: TimeZone) -> Int? {
        let cal = calendar(zone)
        let weeks = FormMonthGrid.weeks(visibleMonth: FormMonthGrid.monthStart(date, calendar: cal), calendar: cal)
        for row in weeks {
            for cell in row {
                if let day = cell, FormMonthGrid.isSelected(day: day, selection: date, calendar: cal) {
                    return FormMonthGrid.dayNumber(day, calendar: cal)
                }
            }
        }
        return nil
    }

    private func saved(_ date: Date, _ zone: TimeZone) -> (day: String, time: String) {
        let parts = calendar(zone).dateComponents([.year, .month, .day, .hour, .minute], from: date)
        return (String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!),
                String(format: "%02d:%02d", parts.hour!, parts.minute!))
    }

    @Test func venueStaysOnTheNamedZoneAcrossPhoneZones() {
        let at = instant(la, 2026, 12, 29, 18, 0)
        let phones = [(tokyo, 30, "Wed, Dec 30 11:00 AM"), (honolulu, 29, "Tue, Dec 29 4:00 PM"), (london, 30, "Wed, Dec 30 2:00 AM")]
        for (phone, phoneDay, phoneLabel) in phones {
            #expect(FormDateValue.text(at, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Tue, Dec 29 6:00 PM")
            #expect(FormDateValue.text(at, showsDate: true, showsTime: true, timeZone: phone, locale: posix) == phoneLabel)
            #expect(selectedDay(at, la) == 29)
            #expect(selectedDay(at, phone) == phoneDay)
            #expect(FormWheelClock.read(at, calendar: calendar(la)) == FormWheelTime(hour: 6, minute: 0, period: 1))
            #expect(FormWheelClock.write(FormWheelTime(hour: 6, minute: 0, period: 1), keepingDayFrom: at, calendar: calendar(la), lowerBound: nil, upperBound: nil) == at)
            #expect(saved(at, la) == ("2026-12-29", "18:00"))
        }
        #expect(FormMonthGrid.monthTitle(at, timeZone: la, locale: posix) == "December 2026")
    }

    @Test func midnightNeighborsKeepTheirDay() {
        let early = instant(la, 2026, 12, 30, 0, 30)
        let late = instant(la, 2026, 12, 29, 23, 30)
        #expect(FormDateValue.text(early, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Wed, Dec 30 12:30 AM")
        #expect(FormDateValue.text(late, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Tue, Dec 29 11:30 PM")
        #expect(selectedDay(early, la) == 30)
        #expect(selectedDay(late, la) == 29)
        #expect(FormWheelClock.read(early, calendar: calendar(la)) == FormWheelTime(hour: 12, minute: 30, period: 0))
        #expect(FormWheelClock.read(late, calendar: calendar(la)) == FormWheelTime(hour: 11, minute: 30, period: 1))
        #expect(FormWheelClock.write(FormWheelTime(hour: 12, minute: 30, period: 0), keepingDayFrom: early, calendar: calendar(la), lowerBound: nil, upperBound: nil) == early)
        #expect(FormWheelClock.write(FormWheelTime(hour: 11, minute: 30, period: 1), keepingDayFrom: late, calendar: calendar(la), lowerBound: nil, upperBound: nil) == late)
        #expect(saved(early, la) == ("2026-12-30", "00:30"))
        #expect(saved(late, la) == ("2026-12-29", "23:30"))
        for phone in [tokyo, honolulu, london] {
            let day = phone == honolulu ? 29 : 30
            #expect(selectedDay(early, phone) == day)
            #expect(selectedDay(late, phone) == day)
        }
    }

    @Test func daylightSavingEdgesStayConsistent() {
        let springEarly = instant(la, 2026, 3, 8, 1, 30)
        let springLate = instant(la, 2026, 3, 8, 3, 30)
        let fallEarly = instant(la, 2026, 11, 1, 0, 30)
        let fallLate = instant(la, 2026, 11, 1, 2, 30)
        #expect(FormDateValue.text(springEarly, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Sun, Mar 8 1:30 AM")
        #expect(FormDateValue.text(springLate, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Sun, Mar 8 3:30 AM")
        #expect(FormDateValue.text(fallEarly, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Sun, Nov 1 12:30 AM")
        #expect(FormDateValue.text(fallLate, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Sun, Nov 1 2:30 AM")
        #expect(selectedDay(springEarly, la) == 8)
        #expect(selectedDay(springLate, la) == 8)
        #expect(selectedDay(fallEarly, la) == 1)
        #expect(selectedDay(fallLate, la) == 1)
        #expect(FormWheelClock.read(springEarly, calendar: calendar(la)) == FormWheelTime(hour: 1, minute: 30, period: 0))
        #expect(FormWheelClock.read(springLate, calendar: calendar(la)) == FormWheelTime(hour: 3, minute: 30, period: 0))
        #expect(FormWheelClock.read(fallEarly, calendar: calendar(la)) == FormWheelTime(hour: 12, minute: 30, period: 0))
        #expect(FormWheelClock.read(fallLate, calendar: calendar(la)) == FormWheelTime(hour: 2, minute: 30, period: 0))
        #expect(FormWheelClock.write(FormWheelTime(hour: 1, minute: 30, period: 0), keepingDayFrom: springEarly, calendar: calendar(la), lowerBound: nil, upperBound: nil) == springEarly)
        #expect(FormWheelClock.write(FormWheelTime(hour: 3, minute: 30, period: 0), keepingDayFrom: springLate, calendar: calendar(la), lowerBound: nil, upperBound: nil) == springLate)
        #expect(FormWheelClock.write(FormWheelTime(hour: 12, minute: 30, period: 0), keepingDayFrom: fallEarly, calendar: calendar(la), lowerBound: nil, upperBound: nil) == fallEarly)
        #expect(FormWheelClock.write(FormWheelTime(hour: 2, minute: 30, period: 0), keepingDayFrom: fallLate, calendar: calendar(la), lowerBound: nil, upperBound: nil) == fallLate)
        #expect(FormMonthGrid.monthTitle(springEarly, timeZone: la, locale: posix) == "March 2026")
        #expect(FormMonthGrid.monthTitle(fallEarly, timeZone: la, locale: posix) == "November 2026")
    }

    @Test func monthEdgesMarkFirstAndLastDay() {
        let cases = [(1, 1, "Thu, Jan 1", 1, "January 2026"), (1, 31, "Sat, Jan 31", 31, "January 2026"),
                     (2, 28, "Sat, Feb 28", 28, "February 2026"), (3, 1, "Sun, Mar 1", 1, "March 2026"),
                     (12, 31, "Thu, Dec 31", 31, "December 2026")]
        for (month, day, label, mark, title) in cases {
            let at = instant(la, 2026, month, day, 12, 0)
            #expect(FormDateValue.text(at, timeZone: la, locale: posix) == label)
            #expect(selectedDay(at, la) == mark)
            #expect(FormMonthGrid.monthTitle(at, timeZone: la, locale: posix) == title)
            #expect(FormWheelClock.read(at, calendar: calendar(la)) == FormWheelTime(hour: 12, minute: 0, period: 1))
            #expect(FormWheelClock.write(FormWheelTime(hour: 12, minute: 0, period: 1), keepingDayFrom: at, calendar: calendar(la), lowerBound: nil, upperBound: nil) == at)
        }
        let cal = calendar(la)
        #expect(FormMonthGrid.monthTitle(FormMonthGrid.shift(FormMonthGrid.monthStart(instant(la, 2026, 1, 15, 12, 0), calendar: cal), byMonths: 1, calendar: cal), timeZone: la, locale: posix) == "February 2026")
        #expect(FormMonthGrid.monthTitle(FormMonthGrid.shift(FormMonthGrid.monthStart(instant(la, 2026, 3, 15, 12, 0), calendar: cal), byMonths: -1, calendar: cal), timeZone: la, locale: posix) == "February 2026")
        #expect(selectedDay(instant(la, 2026, 12, 31, 12, 0), tokyo) == 1)
    }

    @Test func sameZoneMatchesThePhone() {
        let at = instant(la, 2026, 12, 29, 18, 0)
        #expect(FormDateValue.text(at, showsDate: true, showsTime: true, timeZone: la, locale: posix) == "Tue, Dec 29 6:00 PM")
        #expect(selectedDay(at, la) == 29)
        #expect(FormWheelClock.read(at, calendar: calendar(la)) == FormWheelTime(hour: 6, minute: 0, period: 1))
        #expect(saved(at, la) == ("2026-12-29", "18:00"))
    }

    @Test func dateOnlyKeepsThePhoneDay() {
        let birthday = instant(tokyo, 2026, 12, 28, 12, 0)
        #expect(FormDateValue.text(birthday, timeZone: tokyo, locale: posix) == "Mon, Dec 28")
        #expect(FormDateValue.text(birthday, timeZone: la, locale: posix) == "Sun, Dec 27")
        #expect(selectedDay(birthday, tokyo) == 28)
        #expect(selectedDay(birthday, la) == 27)
    }

    @Test func wheelRoundingAndBoundsStayAsToday() {
        let cal = calendar(la)
        #expect(FormWheelClock.read(instant(la, 2026, 12, 29, 18, 7), calendar: cal).minute == 0)
        #expect(FormWheelClock.read(instant(la, 2026, 12, 29, 18, 8), calendar: cal).minute == 15)
        #expect(FormWheelClock.read(instant(la, 2026, 12, 29, 18, 53), calendar: cal).minute == 45)
        let at = instant(la, 2026, 12, 29, 18, 0)
        let lower = instant(la, 2026, 12, 29, 12, 0)
        let upper = instant(la, 2026, 12, 29, 20, 0)
        #expect(FormWheelClock.write(FormWheelTime(hour: 9, minute: 0, period: 0), keepingDayFrom: at, calendar: cal, lowerBound: lower, upperBound: upper) == lower)
        #expect(FormWheelClock.write(FormWheelTime(hour: 11, minute: 0, period: 1), keepingDayFrom: at, calendar: cal, lowerBound: lower, upperBound: upper) == upper)
        #expect(FormMonthGrid.isDisabled(day: instant(la, 2026, 12, 28, 12, 0), lowerBound: lower, calendar: cal))
        #expect(!FormMonthGrid.isDisabled(day: at, lowerBound: lower, calendar: cal))
        #expect(!FormMonthGrid.isDisabled(day: at, lowerBound: nil, calendar: cal))
    }
}
