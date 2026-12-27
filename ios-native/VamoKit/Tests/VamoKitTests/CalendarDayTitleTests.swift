import Foundation
import Testing
@testable import VamoKit

struct CalendarDayTitleTests {
    private static let la = "America/Los_Angeles"
    private static let tokyo = "Asia/Tokyo"
    private static let device = "America/New_York"

    private static func instant(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    private static func unloaded(_ date: String, today: String? = nil, nav: String? = nil, zone: String? = nil, device: String = device, now: String = "2026-12-05T20:00:00.000Z") -> String {
        CalendarDayTitle.resolve(date: date, loadedTitle: nil, loadedToday: today, navToday: nav, zone: zone, deviceZone: device, now: instant(now))
    }

    private static func isRawISO(_ text: String) -> Bool {
        text.range(of: #"\d{4}-\d{2}-\d{2}"#, options: .regularExpression) != nil
    }

    @Test func aLoadedServerTitleIsReturnedUntouchedWhateverTheOtherInputsSay() {
        let title = CalendarDayTitle.resolve(date: "2026-12-05", loadedTitle: "Today · Sat, Dec 5", loadedToday: "2026-12-20", navToday: "2026-12-21",
                                             zone: Self.tokyo, deviceZone: Self.device, now: Self.instant("2027-03-01T00:00:00.000Z"))
        #expect(title == "Today · Sat, Dec 5")
        #expect(CalendarDayTitle.resolve(date: "2026-12-06", loadedTitle: "Tomorrow · Sun, Dec 6", loadedToday: nil, navToday: nil, zone: nil, deviceZone: "Not/AZone", now: Date()) == "Tomorrow · Sun, Dec 6")
        #expect(CalendarDayTitle.resolve(date: "2026-12-08", loadedTitle: "", loadedToday: "2026-12-05", navToday: nil, zone: nil, deviceZone: Self.device, now: Date()) == "")
    }

    @Test func theCurrentDayShowsTodayTheNextDayShowsTomorrowAndEveryOtherDayShowsTheNormalWeekdayAndDate() {
        #expect(Self.unloaded("2026-12-05", today: "2026-12-05") == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", today: "2026-12-05") == "Tomorrow · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-04", today: "2026-12-05") == "Fri, Dec 4")
        #expect(Self.unloaded("2026-12-07", today: "2026-12-05") == "Mon, Dec 7")
        #expect(Self.unloaded("2026-11-28", today: "2026-12-05") == "Sat, Nov 28")
        #expect(Self.unloaded("2027-02-01", today: "2026-12-05") == "Mon, Feb 1")
    }

    @Test func theTitleMatchesTheServerAndFrozenFormatAcrossMonthYearAndLeapBoundaries() {
        #expect(Self.unloaded("2026-12-31", today: "2026-12-31") == "Today · Thu, Dec 31")
        #expect(Self.unloaded("2027-01-01", today: "2026-12-31") == "Tomorrow · Fri, Jan 1")
        #expect(Self.unloaded("2027-01-02", today: "2026-12-31") == "Sat, Jan 2")
        #expect(Self.unloaded("2026-12-31", today: "2027-01-01") == "Thu, Dec 31")
        #expect(Self.unloaded("2028-02-29", today: "2028-02-28") == "Tomorrow · Tue, Feb 29")
        #expect(Self.unloaded("2028-03-01", today: "2028-02-28") == "Wed, Mar 1")
        #expect(Self.unloaded("2028-02-29", today: "2028-02-29") == "Today · Tue, Feb 29")
        #expect(Self.unloaded("2026-03-08", today: "2026-03-08") == "Today · Sun, Mar 8")
        #expect(Self.unloaded("2026-11-01", today: "2026-10-31") == "Tomorrow · Sun, Nov 1")
    }

    @Test func theFallbackAgreesWithTheTitleTheServerSendsForTheSameDay() {
        for (date, today) in [("2026-12-05", "2026-12-05"), ("2026-12-06", "2026-12-05"), ("2026-12-10", "2026-12-05"), ("2027-01-01", "2026-12-31")] {
            #expect(Self.unloaded(date, today: today) == CalendarAgenda.title(date, today: today))
        }
    }

    @Test func noInputCombinationEverProducesARawISODateString() {
        var date = "2026-01-01"
        var checked = 0
        for _ in 0..<420 {
            for today in ["2026-12-05", "2026-02-28", "2028-02-28", "2026-12-31"] {
                #expect(!Self.isRawISO(Self.unloaded(date, today: today)), "\(date) \(today)")
                #expect(!Self.isRawISO(Self.unloaded(date, nav: today)), "\(date) nav \(today)")
            }
            #expect(!Self.isRawISO(Self.unloaded(date, zone: Self.la)), "\(date) zone")
            #expect(!Self.isRawISO(Self.unloaded(date, zone: "Not/AZone", device: "Also/Not")), "\(date) invalid zones")
            date = CivilDate.add(date, days: 1)!
            checked += 1
        }
        #expect(checked == 420)
    }

    @Test func todayComesFromTheLoadedServerValueThenTheProviderZoneThenTheNavigationValueThenTheDeviceZone() {
        let now = "2026-12-06T07:30:00.000Z"
        #expect(Self.unloaded("2026-12-05", today: "2026-12-05", nav: "2026-12-06", zone: Self.tokyo, now: now) == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", today: "2026-12-05", nav: "2026-12-06", zone: Self.tokyo, now: now) == "Tomorrow · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-05", today: nil, nav: "2026-12-05", zone: Self.tokyo, now: now) == "Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", today: nil, nav: "2026-12-05", zone: Self.tokyo, now: now) == "Today · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-05", today: nil, nav: "2026-12-06", zone: Self.la, now: now) == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-05", nav: "2026-12-05", zone: nil, device: Self.tokyo, now: now) == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", nav: "2026-12-06", zone: nil, device: Self.la, now: now) == "Today · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-05", zone: nil, device: Self.la, now: now) == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", zone: nil, device: Self.tokyo, now: now) == "Today · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-05", nav: "2026-12-05", zone: "Not/AZone", device: Self.tokyo, now: now) == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-05", zone: "Not/AZone", device: Self.la, now: now) == "Today · Sat, Dec 5")
    }

    @Test func theNavigationDayIsTheBasisBeforeAnyProviderContextAndTheDeviceZoneOnlyWhenThereIsNone() {
        #expect(Self.unloaded("2026-12-09", nav: "2026-12-09", zone: nil, device: Self.tokyo, now: "2026-12-05T20:00:00.000Z") == "Today · Wed, Dec 9")
        #expect(Self.unloaded("2026-12-06", nav: "2026-12-09", zone: nil, device: Self.tokyo, now: "2026-12-05T20:00:00.000Z") == "Sun, Dec 6")
        #expect(Self.unloaded("2026-12-06", nav: nil, zone: nil, device: Self.tokyo, now: "2026-12-05T20:00:00.000Z") == "Today · Sun, Dec 6")
    }

    @Test func aTimezoneBoundaryMovesTodayWithTheZoneNotWithUTC() {
        let now = "2026-12-06T07:30:00.000Z"
        #expect(Self.unloaded("2026-12-05", zone: Self.la, now: now) == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", zone: Self.la, now: now) == "Tomorrow · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-05", zone: Self.tokyo, now: now) == "Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", zone: Self.tokyo, now: now) == "Today · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-05", zone: "Pacific/Honolulu", now: now) == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-07", zone: "Pacific/Auckland", now: now) == "Tomorrow · Mon, Dec 7")
        #expect(Self.unloaded("2026-12-06", zone: "Pacific/Auckland", now: now) == "Today · Sun, Dec 6")
    }

    @Test func theExactMidnightOfTheZoneFlipsTodayOnTheSecond() {
        #expect(Self.unloaded("2026-12-05", zone: Self.la, now: "2026-12-06T07:59:59.000Z") == "Today · Sat, Dec 5")
        #expect(Self.unloaded("2026-12-05", zone: Self.la, now: "2026-12-06T08:00:00.000Z") == "Sat, Dec 5")
        #expect(Self.unloaded("2026-12-06", zone: Self.la, now: "2026-12-06T08:00:00.000Z") == "Today · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-06", zone: Self.tokyo, now: "2026-12-05T14:59:59.000Z") == "Tomorrow · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-06", zone: Self.tokyo, now: "2026-12-05T15:00:00.000Z") == "Today · Sun, Dec 6")
    }

    @Test func halfHourAndQuarterHourZonesFlipAtTheirOwnMidnight() {
        #expect(Self.unloaded("2026-12-06", zone: "Asia/Kolkata", now: "2026-12-05T18:29:59.000Z") == "Tomorrow · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-06", zone: "Asia/Kolkata", now: "2026-12-05T18:30:00.000Z") == "Today · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-06", zone: "Asia/Kathmandu", now: "2026-12-05T18:14:59.000Z") == "Tomorrow · Sun, Dec 6")
        #expect(Self.unloaded("2026-12-06", zone: "Asia/Kathmandu", now: "2026-12-05T18:15:00.000Z") == "Today · Sun, Dec 6")
    }

    @Test func daylightSavingTransitionsKeepTheCivilDayCorrect() {
        #expect(Self.unloaded("2026-03-08", zone: Self.la, now: "2026-03-08T09:59:59.000Z") == "Today · Sun, Mar 8")
        #expect(Self.unloaded("2026-03-08", zone: Self.la, now: "2026-03-08T10:00:00.000Z") == "Today · Sun, Mar 8")
        #expect(Self.unloaded("2026-03-09", zone: Self.la, now: "2026-03-09T06:59:59.000Z") == "Tomorrow · Mon, Mar 9")
        #expect(Self.unloaded("2026-03-09", zone: Self.la, now: "2026-03-09T07:00:00.000Z") == "Today · Mon, Mar 9")
        #expect(Self.unloaded("2026-10-31", zone: Self.la, now: "2026-11-01T06:59:59.000Z") == "Today · Sat, Oct 31")
        #expect(Self.unloaded("2026-11-01", zone: Self.la, now: "2026-11-01T07:00:00.000Z") == "Today · Sun, Nov 1")
        #expect(Self.unloaded("2026-11-01", zone: Self.la, now: "2026-11-01T08:59:59.000Z") == "Today · Sun, Nov 1")
        #expect(Self.unloaded("2026-11-01", zone: Self.la, now: "2026-11-01T09:00:00.000Z") == "Today · Sun, Nov 1")
        #expect(Self.unloaded("2026-11-02", zone: Self.la, now: "2026-11-01T09:00:00.000Z") == "Tomorrow · Mon, Nov 2")
    }

    @Test func unusableZonesFallBackToTheNormalWeekdayAndDateNeverToAnISOString() {
        #expect(Self.unloaded("2026-12-05", zone: "Not/AZone", device: "Also/Not") == "Sat, Dec 5")
        #expect(Self.unloaded("2026-12-05", zone: "", device: "") == "Sat, Dec 5")
    }

    private static let appFolder: String? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return path }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarDayGrid.swift").path) ? candidate.path : nil
    }()

    @Test(.enabled(if: CalendarDayTitleTests.appFolder != nil))
    func theDayGridUsesTheResolverForTheDayTitleAndLeavesTheWeekTitleAlone() throws {
        let root = try #require(Self.appFolder)
        let grid = try String(contentsOfFile: root + "/CalendarDayGrid.swift", encoding: .utf8)
        let start = try #require(grid.range(of: "    private var title: String {"))
        let end = try #require(grid.range(of: "    var body: some View {", range: start.upperBound..<grid.endIndex))
        let body = String(grid[start.lowerBound..<end.lowerBound])
        #expect(body.components(separatedBy: "CalendarDayTitle.resolve(").count == 2)
        #expect(body.contains("loadedTitle: model.calendar.displayValue?.days.first { $0.date == date }?.title"))
        #expect(body.contains("loadedToday: model.calendar.displayValue?.today") && body.contains("navToday: navigator.coachNav?.today"))
        #expect(body.contains("zone: model.providerTimezone, deviceZone: Business.timeZone.identifier, now: Business.now())"))
        #expect(!body.contains("?.title ?? date"))
        #expect(body.contains("guard let zone = model.providerTimezone, let first = model.dates.first, let last = model.dates.last,"))
        #expect(body.contains("let a = DayFrame.make(date: first, timeZoneId: zone), let b = DayFrame.make(date: last, timeZoneId: zone) else { return date }"))
        #expect(body.contains("return \"\\(VamoFormat.date(a.start, timeZone: zone)) \\u{2013} \\(VamoFormat.date(b.start, timeZone: zone))\""))
        #expect(grid.components(separatedBy: "Text(title).font(.headline).foregroundStyle(EP.text(.primary, on: .green)).accessibilityAddTraits(.isHeader).accessibilityIdentifier(\"calendar.gridTitle\")").count == 2)
    }
}
