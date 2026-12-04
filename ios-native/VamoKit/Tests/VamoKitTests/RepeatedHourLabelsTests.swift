import Foundation
import Testing
@testable import VamoKit

struct RepeatedHourLabelsTests {
    private let la = RepeatedHourLabels(identifier: "America/Los_Angeles")
    private let london = RepeatedHourLabels(identifier: "Europe/London")
    private let lordHowe = RepeatedHourLabels(identifier: "Australia/Lord_Howe")

    private func instant(_ iso: String) -> Date {
        let parsed = ISO8601DateFormatter().date(from: iso)
        return parsed ?? Date(timeIntervalSince1970: 0)
    }

    @Test func theZonesUnderTestAreAvailableAndTheFixtureInstantsParse() {
        #expect(la != nil && london != nil && lordHowe != nil)
        #expect(instant("2026-11-01T09:00:00Z").timeIntervalSince1970 == 1_793_523_600)
    }

    @Test func offsetTextIsTheShortGMTFormWithAMinusSignAndMinutesOnlyWhenNeeded() {
        let samples = [-25200, -28800, 0, 3600, 19800, -34200, 20700, 39600, 37800]
        let texts = samples.map { RepeatedHourLabels.offsetText(seconds: $0) }
        #expect(texts == ["GMT\u{2212}7", "GMT\u{2212}8", "GMT", "GMT+1", "GMT+5:30", "GMT\u{2212}9:30", "GMT+5:45", "GMT+11", "GMT+10:30"])
    }

    @Test func everyInstantOfTheRepeatedLosAngelesHourIsAmbiguousAndNoNeighborIs() throws {
        let zone = try #require(la)
        let flags = [
            "2026-11-01T07:59:59Z", "2026-11-01T08:00:00Z", "2026-11-01T08:30:00Z", "2026-11-01T08:59:59Z",
            "2026-11-01T09:00:00Z", "2026-11-01T09:30:00Z", "2026-11-01T09:59:59Z", "2026-11-01T10:00:00Z",
        ].map { zone.isAmbiguous(instant($0)) }
        #expect(flags == [false, true, true, true, true, true, true, false])
    }

    @Test func theTwoOccurrencesOfOneAMCarryTheirActualOffsetsAndOrdinaryTimesCarryNone() throws {
        let zone = try #require(la)
        let first = zone.time(instant("2026-11-01T08:30:00Z"))
        let second = zone.time(instant("2026-11-01T09:30:00Z"))
        let before = zone.time(instant("2026-11-01T07:59:00Z"))
        let after = zone.time(instant("2026-11-01T10:00:00Z"))
        #expect(first == "1:30 AM GMT\u{2212}7")
        #expect(second == "1:30 AM GMT\u{2212}8")
        #expect(before == "12:59 AM" && after == "2:00 AM")
    }

    @Test func ordinaryDaysAndOrdinaryHoursUseExactlyTheExistingFormatter() throws {
        let zone = try #require(la)
        let instants = ["2026-11-01T06:00:00Z", "2026-11-01T17:45:00Z", "2026-11-02T20:15:00Z", "2026-07-04T19:00:00Z", "2026-03-08T09:30:00Z", "2026-03-08T11:00:00Z"].map { instant($0) }
        let ours = instants.map { zone.time($0) }
        let existing = instants.map { VamoFormat.time($0, timeZone: "America/Los_Angeles") }
        #expect(ours == existing)
    }

    @Test func theSpringForwardDayHasNoAmbiguousTimeAndTheSkippedHourIsNotLabeled() throws {
        let zone = try #require(la)
        let flags = ["2026-03-08T09:59:59Z", "2026-03-08T10:00:00Z", "2026-03-08T10:30:00Z", "2026-03-08T11:00:00Z", "2026-03-08T12:00:00Z"].map { zone.isAmbiguous(instant($0)) }
        #expect(flags == [false, false, false, false, false])
    }

    @Test func aRangeCrossingTheFoldGivesEachAmbiguousEndpointItsOwnOffset() throws {
        let zone = try #require(la)
        let acrossFold = zone.range(from: instant("2026-11-01T08:30:00Z"), to: instant("2026-11-01T09:30:00Z"))
        let startOrdinary = zone.range(from: instant("2026-11-01T07:30:00Z"), to: instant("2026-11-01T09:30:00Z"))
        let endOrdinary = zone.range(from: instant("2026-11-01T08:30:00Z"), to: instant("2026-11-01T10:30:00Z"))
        let sameOccurrence = zone.range(from: instant("2026-11-01T08:10:00Z"), to: instant("2026-11-01T08:50:00Z"))
        let ordinary = zone.range(from: instant("2026-11-02T17:00:00Z"), to: instant("2026-11-02T18:00:00Z"))
        #expect(acrossFold == "1:30 AM GMT\u{2212}7 – 1:30 AM GMT\u{2212}8")
        #expect(startOrdinary == "12:30 AM – 1:30 AM GMT\u{2212}8")
        #expect(endOrdinary == "1:30 AM GMT\u{2212}7 – 2:30 AM")
        #expect(sameOccurrence == "1:10 AM GMT\u{2212}7 – 1:50 AM GMT\u{2212}7")
        #expect(ordinary == "9:00 AM – 10:00 AM")
    }

    @Test func callersCanSupplyTheirOwnOrdinaryTextAndOnlyAmbiguousEndpointsGetTheOffset() throws {
        let zone = try #require(la)
        let gutter = ["2026-11-01T07:00:00Z", "2026-11-01T08:00:00Z", "2026-11-01T09:00:00Z", "2026-11-01T10:00:00Z"].map { instant($0) }
        let hours = ["12 AM", "1 AM", "1 AM", "2 AM"]
        let labels = zip(hours, gutter).map { zone.label($0.0, at: $0.1) }
        let range = zone.range(startText: "1 AM", start: gutter[1], endText: "1 AM", end: gutter[2])
        #expect(labels == ["12 AM", "1 AM GMT\u{2212}7", "1 AM GMT\u{2212}8", "2 AM"])
        #expect(range == "1 AM GMT\u{2212}7 – 1 AM GMT\u{2212}8")
    }

    @Test func theLondonFoldLabelsTheZeroOffsetAsPlainGMTAndTheSummerOffsetAsGMTPlusOne() throws {
        let zone = try #require(london)
        let summer = zone.time(instant("2026-10-25T00:30:00Z"))
        let winter = zone.time(instant("2026-10-25T01:30:00Z"))
        let before = zone.time(instant("2026-10-24T23:59:00Z"))
        let after = zone.time(instant("2026-10-25T02:00:00Z"))
        #expect(summer == "1:30 AM GMT+1" && winter == "1:30 AM GMT")
        #expect(before == "12:59 AM" && after == "2:00 AM")
    }

    @Test func aHalfHourFoldIsDetectedWithItsRealOffsets() throws {
        let zone = try #require(lordHowe)
        let flags = ["2026-04-04T14:29:00Z", "2026-04-04T14:30:00Z", "2026-04-04T14:45:00Z", "2026-04-04T15:00:00Z", "2026-04-04T15:15:00Z", "2026-04-04T15:30:00Z"].map { zone.isAmbiguous(instant($0)) }
        let first = zone.time(instant("2026-04-04T14:45:00Z"))
        let second = zone.time(instant("2026-04-04T15:15:00Z"))
        #expect(flags == [false, true, true, true, true, false])
        #expect(first == "1:45 AM GMT+11" && second == "1:45 AM GMT+10:30")
    }

    @Test func aZoneWithoutDaylightSavingIsNeverAmbiguous() throws {
        let kolkata = try #require(RepeatedHourLabels(identifier: "Asia/Kolkata"))
        let flags = ["2026-01-01T00:00:00Z", "2026-06-15T12:00:00Z", "2026-11-01T09:00:00Z"].map { kolkata.isAmbiguous(instant($0)) }
        #expect(flags == [false, false, false])
    }

    @Test func anUnknownZoneIdentifierHasNoFormatter() {
        let unknown = RepeatedHourLabels(identifier: "Not/AZone")
        #expect(unknown == nil)
    }
}
