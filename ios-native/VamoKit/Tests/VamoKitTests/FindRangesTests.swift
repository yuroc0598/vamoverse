import Foundation
import Testing
@testable import VamoKit

struct FindRangesTests {
    private static let today = "2026-12-08"

    private static func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func weekdaysAreComputedFromCivilDatesWithSundayAsZero() {
        #expect(FindCalendar.weekday("1970-01-01") == 4)
        #expect(FindCalendar.weekday("2026-12-06") == 0 && FindCalendar.weekday("2026-12-07") == 1 && FindCalendar.weekday("2026-12-08") == 2 && FindCalendar.weekday("2026-12-12") == 6)
        #expect(FindCalendar.weekday("2024-02-29") == 4 && FindCalendar.weekday("1969-12-31") == 3 && FindCalendar.weekday("not a date") == nil)
    }

    @Test func monthsNavigateAcrossYearsAndTheGridStartsOnSundayWithWholeWeeks() throws {
        #expect(FindCalendar.shiftMonth("2026-12", by: 1) == "2027-01" && FindCalendar.shiftMonth("2027-01", by: -1) == "2026-12" && FindCalendar.shiftMonth("2026-03", by: -3) == "2025-12")
        #expect(FindCalendar.monthTitle("2026-12") == "December 2026" && FindCalendar.shortLabel("2026-12-08") == "Dec 8")
        let grid = try #require(FindCalendar.monthGrid("2026-12"))
        #expect(grid.count % 7 == 0 && grid.first == "2026-11-29" && grid.last == "2027-01-02" && grid.count == 35)
        #expect(FindCalendar.weekday(grid[0]) == 0 && FindCalendar.monthGrid("2026-02")?.first == "2026-02-01" && FindCalendar.monthGrid("2026-02")?.count == 28)
    }

    @Test func quickDatesMatchTheApprovedChoices() throws {
        #expect(FindDateRange.anyLabel == "Any day" && FindDateRange.Quick.allCases.map(\.label) == ["Today", "Tomorrow", "This weekend"])
        let todayRange = try #require(FindDateRange.quick(.today, today: Self.today))
        let tomorrow = try #require(FindDateRange.quick(.tomorrow, today: Self.today))
        let weekend = try #require(FindDateRange.quick(.weekend, today: Self.today))
        #expect(todayRange.from == "2026-12-08" && todayRange.to == "2026-12-08" && tomorrow.from == "2026-12-09")
        #expect(weekend.from == "2026-12-12" && weekend.to == "2026-12-13")
        #expect(todayRange.label(today: Self.today) == "Today" && tomorrow.label(today: Self.today) == "Tomorrow" && weekend.label(today: Self.today) == "This weekend")
    }

    @Test func theWeekendNeverStartsInThePast() throws {
        let saturday = try #require(FindDateRange.quick(.weekend, today: "2026-12-12"))
        let sunday = try #require(FindDateRange.quick(.weekend, today: "2026-12-13"))
        #expect(saturday.from == "2026-12-12" && saturday.to == "2026-12-13")
        #expect(sunday.from == "2026-12-13" && sunday.to == "2026-12-13")
        #expect(FindDateRange.quick(.today, today: "bad") == nil)
    }

    @Test func dateChipLabelsFollowTheApprovedFormats() throws {
        func label(_ a: String, _ b: String) throws -> String { try #require(FindDateRange(from: a, to: b)).label(today: Self.today) }
        #expect(try label("2026-12-08", "2026-12-08") == "Today" && label("2026-12-09", "2026-12-09") == "Tomorrow" && label("2026-12-15", "2026-12-15") == "Dec 15")
        #expect(try label("2026-12-12", "2026-12-14") == "Dec 12–14" && label("2026-12-30", "2027-01-02") == "Dec 30–Jan 2")
        #expect(try label("2026-12-14", "2026-12-12") == "Dec 12–14")
        #expect(FindDateRange(from: "2026-13-01", to: "2026-12-01") == nil && FindDateRange(from: "2026-12-01", to: "bad") == nil)
    }

    @Test func aTwoTapRangeIsSortedAndTheHintSaysWhatToDoNext() {
        var pick = FindDateSelection(saved: nil, today: Self.today)
        #expect(pick.month == "2026-12" && !pick.canApply && pick.hint(today: Self.today) == "Pick a date, or two dates for a range.")
        pick.tap("2026-12-14", today: Self.today)
        #expect(pick.canApply && pick.isSelected("2026-12-14") && !pick.isSelected("2026-12-13") && pick.hint(today: Self.today) == "Dec 14 · Tap another date for a range, or apply.")
        pick.tap("2026-12-11", today: Self.today)
        #expect(pick.range == FindDateRange(from: "2026-12-11", to: "2026-12-14") && pick.isSelected("2026-12-12") && pick.hint(today: Self.today) == "Dec 11–14 · Apply this date range.")
        pick.tap("2026-12-20", today: Self.today)
        #expect(pick.range == FindDateRange(from: "2026-12-20", to: "2026-12-20"))
    }

    @Test func pastDatesCannotBePickedAndMonthsStopAtTheCurrentMonth() {
        var pick = FindDateSelection(saved: nil, today: Self.today)
        pick.tap("2026-12-07", today: Self.today)
        #expect(!pick.canApply)
        #expect(!pick.canGoBack(today: Self.today))
        pick.move(-1, today: Self.today)
        #expect(pick.month == "2026-12")
        pick.move(1, today: Self.today)
        #expect(pick.month == "2027-01" && pick.canGoBack(today: Self.today))
        pick.move(-1, today: Self.today)
        #expect(pick.month == "2026-12")
    }

    @Test func aSavedRangeReopensOnItsOwnMonthWithItsDatesSelected() {
        let saved = FindDateRange(from: "2027-01-03", to: "2027-01-05")
        let pick = FindDateSelection(saved: saved, today: Self.today)
        #expect(pick.month == "2027-01" && pick.isSelected("2027-01-04") && !pick.isSelected("2027-01-06") && pick.canApply)
    }

    @Test func quickTimesUseInclusiveMinuteBoundsThatDoNotOverlap() {
        #expect(FindTimeRange.Quick.allCases.map(\.label) == ["Morning", "Afternoon", "Evening"] && FindTimeRange.anyLabel == "Any time")
        let ranges = FindTimeRange.Quick.allCases.map(\.minutes)
        #expect(ranges == [0...719, 720...1019, 1020...1439])
        #expect(ranges[0].upperBound + 1 == ranges[1].lowerBound && ranges[1].upperBound + 1 == ranges[2].lowerBound)
        let afternoon = FindTimeRange(.afternoon)
        #expect(afternoon.fromMinutes == 720 && afternoon.toMinutes == 1019 && afternoon.label == "Afternoon" && afternoon.quick == .afternoon)
    }

    @Test func timeLabelsDropTheFirstSuffixOnlyWhenBothSidesShareIt() throws {
        func label(_ a: Int, _ b: Int) throws -> String { try #require(FindTimeRange(from: a, to: b)).label }
        #expect(try label(900, 1020) == "3–5 PM")
        #expect(try label(660, 780) == "11 AM–1 PM")
        #expect(try label(570, 630) == "9:30–10:30 AM")
        #expect(try label(690, 780) == "11:30 AM–1 PM")
        #expect(try label(0, 60) == "12–1 AM")
        #expect(try label(720, 780) == "12–1 PM")
        #expect(FindTimeRange.clock(0) == "12 AM" && FindTimeRange.clock(725) == "12:05 PM" && FindTimeRange.clock(1439) == "11:59 PM" && FindTimeRange.shortcutLabel == "Tomorrow · 3–5 PM")
    }

    @Test func aCustomRangeNeedsAnEndAfterTheStart() {
        #expect(FindTimeRange(from: 600, to: 600) == nil && FindTimeRange(from: 700, to: 600) == nil && FindTimeRange(from: -1, to: 5) == nil && FindTimeRange(from: 0, to: 1440) == nil)
        #expect(FindTimeRange.validated(from: 700, to: 600) == .failure(.endBeforeStart) && FindTimeError.endBeforeStart.message == "Choose an end time after the start.")
        #expect(FindTimeRange.validated(from: 600, to: 601) == .success(FindTimeRange(from: 600, to: 601)!))
        #expect(FindTimeRange(from: FindTimeRange.defaultFrom, to: FindTimeRange.defaultTo)?.label == "3–5 PM")
    }

    @Test func priceRangesSnapToFiveDollarsAndStayInsideZeroToOneFifty() throws {
        #expect(FindPriceRange.snap(-20) == 0 && FindPriceRange.snap(2) == 0 && FindPriceRange.snap(3) == 5 && FindPriceRange.snap(47) == 45 && FindPriceRange.snap(48) == 50 && FindPriceRange.snap(999) == 150)
        let range = try #require(FindPriceRange(low: 23, high: 112))
        #expect(range.low == 25 && range.high == 110 && FindPriceRange(low: 100, high: 50) == nil)
        #expect(FindPriceRange.floor == 0 && FindPriceRange.ceiling == 150 && FindPriceRange.step == 5 && FindPriceRange.anyLabel == "Any price")
    }

    @Test func thePriceLabelAddsAPlusOnlyAtTheOpenEnd() throws {
        #expect(FindPriceRange.full.label == "$0 – $150+" && FindPriceRange(low: 40, high: 120)?.label == "$40 – $120" && FindPriceRange(low: 40, high: 150)?.label == "$40 – $150+")
        #expect(FindPriceRange.text(low: 5, high: 5) == "$5 – $5")
        #expect(FindPriceRange.full.isFullRange && FindPriceRange(low: 0, high: 150)?.isOpenEnded == true && FindPriceRange(low: 0, high: 145)?.isOpenEnded == false)
    }

    @Test func theFullRangeIsNotAFilterAndEveryOtherRangeIsSentExactly() throws {
        #expect(FindPriceRange.active(low: 0, high: 150) == nil && FindPriceRange.active(low: 100, high: 50) == nil)
        let open = try #require(FindPriceRange.active(low: 40, high: 150))
        #expect(open.minPriceCents == 4000 && open.maxPriceCents == nil)
        let closed = try #require(FindPriceRange.active(low: 0, high: 60))
        #expect(closed.minPriceCents == nil && closed.maxPriceCents == 6000)
        let both = try #require(FindPriceRange.active(low: 15, high: 95))
        #expect(both.minPriceCents == 1500 && both.maxPriceCents == 9500)
    }

    @Test func handlesNeverCrossAndEachMoveSnaps() throws {
        let range = try #require(FindPriceRange(low: 40, high: 90))
        #expect(range.moving(low: 200)?.low == 90 && range.moving(low: 12)?.low == 10 && range.moving(high: 10)?.high == 40 && range.moving(high: 500)?.high == 150)
        #expect(range.moving(low: -50)?.low == 0 && range.moving(high: 93)?.high == 95)
    }

    @Test func settingThePriceLiveKeepsOnlyARealFilterAndResetClearsIt() {
        var filters = FindFilters()
        filters.setPrice(low: 20, high: 80)
        #expect(filters.price == FindPriceRange(low: 20, high: 80) && filters.hasFilters)
        filters.setPrice(low: 0, high: 150)
        #expect(filters.price == nil && !filters.hasFilters)
        filters.setPrice(low: 30, high: 150)
        filters.resetPrice()
        #expect(filters.price == nil)
    }

    @Test func theTomorrowAfternoonShortcutSetsBothChips() {
        var filters = FindFilters()
        filters.applyTomorrowAfternoon(today: Self.today)
        #expect(filters.dates == FindDateRange.quick(.tomorrow, today: Self.today) && filters.times == FindTimeRange(from: 900, to: 1020) && filters.times?.label == "3–5 PM")
    }

    @Test func theRequestCarriesEachRangeExactlyAndOmitsWhatIsNotChosen() throws {
        var filters = FindFilters()
        let none = try Self.object(filters.input(query: "", viewer: FindViewer(children: [])))
        #expect(Set(none.keys) == ["matchLevel"])
        filters.dates = FindDateRange.quick(.weekend, today: Self.today)
        filters.times = FindTimeRange(.evening)
        filters.setPrice(low: 40, high: 150)
        let body = try Self.object(filters.input(query: "", viewer: FindViewer(children: [])))
        #expect(body["dateFrom"] as? String == "2026-12-12" && body["dateTo"] as? String == "2026-12-13")
        #expect(body["timeFromMinutes"] as? Int == 1020 && body["timeToMinutes"] as? Int == 1439)
        #expect(body["minPriceCents"] as? Int == 4000 && body["maxPriceCents"] == nil && body["days"] == nil && body["times"] == nil)
    }

    @Test func theWhatRowKeepsFourChipsOnOneLineAndShowsAnOverflowChoiceOnMore() {
        var filters = FindFilters()
        #expect(FindWhat.primary.count + 1 == 5 && !filters.what.isOverflow)
        filters.what = .camp
        #expect(filters.what.isOverflow && filters.input(query: "", viewer: FindViewer(children: [])).what == ["camp"])
        filters.what = .tournament
        #expect(filters.what.isOverflow && filters.input(query: "", viewer: FindViewer(children: [])).what == ["tournament"])
    }

    @Test func theWhatRowShowsAsManyChipsAsFitAndPutsTheRestUnderMore() {
        let wide = FindWhat.layout(visible: 4)
        #expect(wide.shown.map(\.label) == ["All", "Private", "Group", "Paid hitting"] && wide.more.map(\.label) == ["Camps", "Tournaments"])
        let narrow = FindWhat.layout(visible: 2)
        #expect(narrow.shown.map(\.label) == ["All", "Private"] && narrow.more.map(\.label) == ["Group", "Paid hitting", "Camps", "Tournaments"])
        #expect(FindWhat.layout(visible: 0).shown == [.all] && FindWhat.layout(visible: 9).shown.count == 4)
        for visible in 1...4 {
            let split = FindWhat.layout(visible: visible)
            #expect(Set(split.shown + split.more) == Set(FindWhat.allCases) && split.shown.count + split.more.count == 6)
        }
    }

    @Test func theMoreChipNamesTheChosenHiddenOptionAndIsOtherwiseJustMore() {
        let wide = FindWhat.layout(visible: 4).more
        #expect(FindWhat.moreTitle(selected: .all, more: wide) == "More" && FindWhat.moreTitle(selected: .group, more: wide) == "More")
        #expect(FindWhat.moreTitle(selected: .camp, more: wide) == "Camps" && FindWhat.moreTitle(selected: .tournament, more: wide) == "Tournaments")
        let narrow = FindWhat.layout(visible: 2).more
        #expect(FindWhat.moreTitle(selected: .hitting, more: narrow) == "Paid hitting" && FindWhat.moreTitle(selected: .privateLesson, more: narrow) == "More")
    }

    @Test func datesBeyondNinetyDaysCannotBePickedAndTheCalendarStopsThere() {
        #expect(FindCalendar.horizonDays == 90)
        #expect(FindCalendar.isPickable("2026-12-08", today: Self.today) && FindCalendar.isPickable("2027-03-08", today: Self.today))
        #expect(!FindCalendar.isPickable("2027-03-09", today: Self.today) && !FindCalendar.isPickable("2026-12-07", today: Self.today) && !FindCalendar.isPickable("junk", today: Self.today))
        var pick = FindDateSelection(saved: nil, today: Self.today)
        pick.tap("2027-03-09", today: Self.today)
        #expect(!pick.canApply)
        pick.tap("2027-03-08", today: Self.today)
        #expect(pick.range == FindDateRange(from: "2027-03-08", to: "2027-03-08"))
        for _ in 0..<6 { pick.move(1, today: Self.today) }
        #expect(pick.month == "2027-03" && !pick.canGoForward(today: Self.today))
        pick.move(-1, today: Self.today)
        #expect(pick.month == "2027-02" && pick.canGoForward(today: Self.today))
    }

    @Test func todayComesFromTheDeviceClockInTheGivenZone() throws {
        let instant = try #require(ISO8601DateFormatter().date(from: "2026-12-09T03:30:00Z"))
        let la = try #require(TimeZone(identifier: "America/Los_Angeles")), tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
        #expect(FindCalendar.civilDate(now: instant, timeZone: la) == "2026-12-08")
        #expect(FindCalendar.civilDate(now: instant, timeZone: tokyo) == "2026-12-09")
        #expect(FindCalendar.civilDate(now: instant, timeZone: TimeZone(identifier: "UTC")!) == "2026-12-09")
    }

    @Test func timePickersBridgeToMinutesAndBackInTheirOwnCalendar() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
        let reference = try #require(ISO8601DateFormatter().date(from: "2026-12-08T20:00:00Z"))
        for minutes in [0, 59, 60, 725, 900, 1020, 1439] {
            let date = FindTimeRange.date(minutes: minutes, on: reference, calendar: calendar)
            #expect(FindTimeRange.minutes(of: date, calendar: calendar) == minutes)
        }
    }

    @Test func dayCellsAreSpokenWithTheWeekdayMonthDayAndYear() {
        #expect(FindCalendar.longLabel("2026-12-08") == "Tuesday, December 8, 2026" && FindCalendar.longLabel("2027-01-03") == "Sunday, January 3, 2027" && FindCalendar.longLabel("bad") == "bad")
    }
}
