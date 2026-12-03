import Foundation
import Testing
@testable import VamoKit

struct BookableHoursTests {
    private func block(_ weekday: Int, _ start: String, _ end: String, court: String? = nil) -> HoursBlock {
        HoursBlock(weekday: weekday, startTime: start, endTime: end, courtId: court)
    }

    private func line(_ blocks: [HoursBlock]) -> String? { BookableHoursLine.text(blocks: blocks) }

    @Test func consecutiveWeekdaysWithTheSameWindowCollapse() {
        let blocks = (1...5).map { block($0, "15:00", "20:00") }
        let text = line(blocks)
        #expect(text == "Mon–Fri 3–8 PM")
    }

    @Test func sundayComesLastAndSaturdayAndSundayCollapseWhenAlike() {
        let blocks = [block(0, "09:00", "12:00"), block(6, "09:00", "12:00"), block(1, "15:00", "20:00")]
        let text = line(blocks)
        #expect(text == "Mon 3–8 PM · Sat–Sun 9 AM–12 PM")
    }

    @Test func aWindowAcrossNoonKeepsBothMeridiems() {
        let text = line([block(6, "08:00", "12:00"), block(2, "11:00", "13:00")])
        #expect(text == "Tue 11 AM–1 PM · Sat 8 AM–12 PM")
    }

    @Test func minutesShowOnlyWhenNotZeroAndStayExact() {
        let text = line([block(3, "15:30", "16:45"), block(4, "08:05", "09:00")])
        #expect(text == "Wed 3:30–4:45 PM · Thu 8:05–9 AM")
    }

    @Test func splitWindowsOnOneDayAreListedInTimeOrder() {
        let text = line([block(5, "15:00", "20:00"), block(5, "07:00", "09:00")])
        #expect(text == "Fri 7–9 AM, 3–8 PM")
    }

    @Test func touchingWindowsOnOneDayMergeEvenWithDifferentCourts() {
        let text = line([block(1, "15:00", "17:00", court: "crt_a"), block(1, "17:00", "20:00", court: "crt_b")])
        #expect(text == "Mon 3–8 PM")
    }

    @Test func aDayBetweenTwoAlikeDaysBreaksTheCollapse() {
        let text = line([block(1, "15:00", "20:00"), block(3, "15:00", "20:00")])
        #expect(text == "Mon 3–8 PM · Wed 3–8 PM")
    }

    @Test func alikeDaysThatAreNotAdjacentInTheWeekDoNotCollapseAcrossAGap() {
        let text = line([block(1, "10:00", "11:00"), block(2, "10:00", "11:00"), block(4, "10:00", "11:00")])
        #expect(text == "Mon–Tue 10–11 AM · Thu 10–11 AM")
    }

    @Test func midnightAndNoonAreTwelve() {
        let text = line([block(2, "00:00", "00:30"), block(3, "12:00", "12:30")])
        #expect(text == "Tue 12–12:30 AM · Wed 12–12:30 PM")
    }

    @Test func theInputOrderDoesNotMatterAndTheSourceIsNotMutated() {
        let source = [block(5, "15:00", "20:00", court: "crt_a"), block(1, "09:00", "10:00"), block(5, "07:00", "09:00", court: "crt_b")]
        let copy = source
        let text = line(source)
        #expect(text == "Mon 9–10 AM · Fri 7–9 AM, 3–8 PM")
        let courtIds = source.map { $0.courtId }
        #expect(source == copy)
        #expect(courtIds == ["crt_a", nil, "crt_b"])
    }

    @Test func aSuccessfulEmptyWeekIsNotSetAndCarriesTheGap() {
        let hours = ProviderHours(timezone: "America/Los_Angeles", gapMinutes: 15, hours: [])
        let presentation = BookableHoursPresentation.make(from: hours)
        let subtitle = presentation.subtitle
        #expect(presentation == .notSet(gapMinutes: 15))
        #expect(subtitle == "Not set · 15 min between lessons")
        let none = BookableHoursPresentation.make(from: ProviderHours(timezone: "America/Los_Angeles", gapMinutes: 0, hours: []))
        let noneSubtitle = none.subtitle
        #expect(noneSubtitle == "Not set")
    }

    @Test func aFailedOrMissingReadIsUnavailableAndNeverNotSet() {
        let missing = BookableHoursPresentation.make(from: nil)
        let subtitle = missing.subtitle
        #expect(missing == .unavailable)
        #expect(subtitle == nil)
    }

    @Test func aMalformedOrOverlappingWindowIsUnavailableRatherThanAGuessedLine() {
        let badTime = ProviderHours(timezone: "UTC", gapMinutes: 0, hours: [block(1, "25:00", "26:00")])
        let backwards = ProviderHours(timezone: "UTC", gapMinutes: 0, hours: [block(1, "16:00", "15:00")])
        let overlapping = ProviderHours(timezone: "UTC", gapMinutes: 0, hours: [block(1, "15:00", "17:00"), block(1, "16:00", "18:00")])
        let badDay = ProviderHours(timezone: "UTC", gapMinutes: 0, hours: [block(7, "15:00", "16:00")])
        let first = BookableHoursPresentation.make(from: badTime)
        let second = BookableHoursPresentation.make(from: backwards)
        let third = BookableHoursPresentation.make(from: overlapping)
        let fourth = BookableHoursPresentation.make(from: badDay)
        #expect(first == .unavailable)
        #expect(second == .unavailable)
        #expect(third == .unavailable)
        #expect(fourth == .unavailable)
    }

    @Test func theGapSuffixAppearsOnlyForAPositiveGap() {
        let blocks = [block(6, "08:00", "12:00")]
        let zero = BookableHoursPresentation.make(from: ProviderHours(timezone: "UTC", gapMinutes: 0, hours: blocks))
        let thirty = BookableHoursPresentation.make(from: ProviderHours(timezone: "UTC", gapMinutes: 30, hours: blocks))
        let zeroText = zero.subtitle
        let thirtyText = thirty.subtitle
        #expect(zeroText == "Sat 8 AM–12 PM")
        #expect(thirtyText == "Sat 8 AM–12 PM · 30 min between lessons")
    }

    @Test func hoursGetDecodesTheServerShapeWithProviderLocalTimesAndCourts() throws {
        let json = """
        {"timezone":"America/Los_Angeles","gapMinutes":15,"hours":[
          {"weekday":1,"startTime":"15:00","endTime":"20:00","courtId":"crt_a"},
          {"weekday":6,"startTime":"08:00","endTime":"12:00","courtId":null}]}
        """
        let decoded = try VamoJSON.decoder().decode(ProviderHours.self, from: Data(json.utf8))
        #expect(decoded.timezone == "America/Los_Angeles")
        #expect(decoded.gapMinutes == 15)
        #expect(decoded.hours.count == 2)
        #expect(decoded.hours[0].courtId == "crt_a")
        #expect(decoded.hours[1].courtId == nil)
        let presentation = BookableHoursPresentation.make(from: decoded)
        let subtitle = presentation.subtitle
        #expect(subtitle == "Mon 3–8 PM · Sat 8 AM–12 PM · 15 min between lessons")
    }

    @Test func theCommandNameIsTheServersHoursGet() {
        let command: Command<NoInput, ProviderHours> = .hoursGet
        #expect(command.name == "hours.get")
    }

    @Test func courtsShowTheirNamesOrNotSetOrUnavailable() throws {
        let json = """
        [{"id":"crt_a","name":"Fremont Tennis Center","address":null,"notes":null,"bookingUrl":null,"bookingNote":null},
         {"id":"crt_b","name":"Cuesta Park","address":null,"notes":null,"bookingUrl":null,"bookingNote":null}]
        """
        let courts = try VamoJSON.decoder().decode([Court].self, from: Data(json.utf8))
        let named = CourtsLine.make(from: courts)
        let namedText = CourtsLine.subtitle(named)
        #expect(named == .names("Fremont Tennis Center, Cuesta Park"))
        #expect(namedText == "Fremont Tennis Center, Cuesta Park")
        let empty = CourtsLine.make(from: [])
        let emptyText = CourtsLine.subtitle(empty)
        #expect(empty == .notSet)
        #expect(emptyText == "Not set")
        let failed = CourtsLine.make(from: nil)
        let failedText = CourtsLine.subtitle(failed)
        #expect(failed == .unavailable)
        #expect(failedText == nil)
    }
}
