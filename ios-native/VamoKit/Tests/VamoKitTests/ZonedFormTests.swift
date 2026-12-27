import Foundation
import Testing
@testable import VamoKit

struct ZonedFormTests {
    private let camps = ["America/Los_Angeles", "America/New_York", "Europe/Berlin", "Asia/Tokyo", "Pacific/Honolulu", "Pacific/Auckland"]
    private let days = ["2026-12-22", "2026-12-31", "2027-01-01", "2027-03-14", "2027-03-28", "2027-11-07"]

    @Test func aSavedDayComesInAndGoesOutAsTheSameDay() throws {
        for camp in camps {
            for day in days {
                let opened = try #require(Zoned.noon(day, timeZone: camp))
                #expect(Zoned.strings(opened, timeZone: camp).date == day, "\(camp) \(day)")
            }
        }
    }

    @Test func aSavedTimeAndDeadlineComeInAndGoOutUnchanged() throws {
        for camp in camps {
            for (day, time) in [("2026-12-22", "09:00"), ("2026-12-22", "15:30"), ("2027-03-14", "08:15"), ("2026-12-20", "23:59")] {
                let opened = try #require(Zoned.date(day, time, timeZone: camp))
                let saved = Zoned.strings(opened, timeZone: camp)
                #expect(saved.date == day && saved.time == time, "\(camp) \(day) \(time)")
            }
        }
    }

    @Test func theLabelSaysTheCampsDayOnAPhoneInTokyoAndInHonolulu() throws {
        let camp = "America/Los_Angeles", english = Locale(identifier: "en_US")
        let zone = try #require(TimeZone(identifier: camp)), tokyo = try #require(TimeZone(identifier: "Asia/Tokyo")), honolulu = try #require(TimeZone(identifier: "Pacific/Honolulu"))
        let first = try #require(Zoned.noon("2026-12-22", timeZone: camp)), nine = try #require(Zoned.date("2026-12-22", "09:00", timeZone: camp))
        #expect(FormDateValue.text(first, timeZone: zone, locale: english) == "Tue, Dec 22")
        #expect(FormDateValue.text(first, timeZone: tokyo, locale: english) == "Wed, Dec 23", "without the camp's zone the phone would name the next day")
        #expect(FormDateValue.text(nine, showsDate: false, showsTime: true, timeZone: zone, locale: english) == "9:00 AM")
        #expect(FormDateValue.text(nine, showsDate: false, showsTime: true, timeZone: honolulu, locale: english) == "7:00 AM")
        #expect(Zoned.strings(first, timeZone: "Asia/Tokyo").date == "2026-12-23", "and it would save it, too")
    }

    @Test func pickingADayKeepsTheCampsDay() throws {
        let camp = "America/Los_Angeles", calendar = FormMonthGrid.zoned(timeZone: TimeZone(identifier: camp))
        let opened = try #require(Zoned.noon("2026-12-22", timeZone: camp)), other = try #require(Zoned.date("2026-12-24", "00:00", timeZone: camp))
        let picked = try #require(FormMonthGrid.pick(day: other, keepingTimeFrom: opened, calendar: calendar))
        #expect(Zoned.strings(picked, timeZone: camp).date == "2026-12-24")
    }
}
