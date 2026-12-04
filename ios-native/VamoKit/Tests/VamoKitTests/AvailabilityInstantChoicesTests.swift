import Foundation
import Testing
@testable import VamoKit

struct AvailabilityInstantChoicesTests {
    private let zone = "America/Los_Angeles"

    private func frame(_ date: String) throws -> DayFrame { try #require(DayFrame.make(date: date, timeZoneId: zone)) }

    private func instant(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso) ?? Date(timeIntervalSince1970: 0) }

    @Test func anOrdinaryDayOffersEveryFiveMinutesAndTheDayEndOnlyForAnEnd() throws {
        let day = try frame("2027-06-10")
        let starts = AvailabilityInstantChoices.options(frame: day, including: nil, includesDayEnd: false)
        let ends = AvailabilityInstantChoices.options(frame: day, including: nil, includesDayEnd: true)
        #expect(starts.count == 288 && starts.first == day.start && !starts.contains(day.end))
        #expect(ends.count == 289 && ends.last == day.end)
    }

    @Test func aFallBackDayOffersBothOccurrencesOfEveryRepeatedInstantAsDistinctChoices() throws {
        let day = try frame("2027-11-07")
        let starts = AvailabilityInstantChoices.options(frame: day, including: nil, includesDayEnd: false)
        let firstOne = instant("2027-11-07T08:30:00Z")
        let secondOne = instant("2027-11-07T09:30:00Z")
        #expect(starts.count == 300)
        #expect(starts.contains(firstOne) && starts.contains(secondOne))
        #expect(Set(starts).count == starts.count)
    }

    @Test func aSpringForwardDayOffersNoInstantInTheSkippedHour() throws {
        let day = try frame("2027-03-14")
        let starts = AvailabilityInstantChoices.options(frame: day, including: nil, includesDayEnd: false)
        #expect(starts.count == 276)
        #expect(starts.first == day.start)
    }

    @Test func aCurrentValueOffTheFiveMinuteGridIsKeptAndOneOutsideTheDayIsNot() throws {
        let day = try frame("2027-06-10")
        let offGrid = day.start.addingTimeInterval(37 * 60 + 11 * 3600)
        let before = day.start.addingTimeInterval(-60)
        let after = day.end.addingTimeInterval(60)
        let kept = AvailabilityInstantChoices.options(frame: day, including: offGrid, includesDayEnd: false)
        let early = AvailabilityInstantChoices.options(frame: day, including: before, includesDayEnd: false)
        let late = AvailabilityInstantChoices.options(frame: day, including: after, includesDayEnd: true)
        #expect(kept.contains(offGrid) && kept.count == 289)
        #expect(!early.contains(before) && early.count == 288)
        #expect(!late.contains(after) && late.count == 289)
        #expect(kept == kept.sorted())
    }

    @Test func theDefaultEndIsTheStartPlusTheContextLengthClippedToTheDayAndAnHourWhenUnknown() throws {
        let day = try frame("2027-06-10")
        let start = day.start.addingTimeInterval(9 * 3600)
        let withLength = AvailabilityInstantChoices.defaultEnd(start: start, minutes: 45, dayEnd: day.end)
        let unknown = AvailabilityInstantChoices.defaultEnd(start: start, minutes: nil, dayEnd: day.end)
        let clipped = AvailabilityInstantChoices.defaultEnd(start: day.end.addingTimeInterval(-600), minutes: 60, dayEnd: day.end)
        #expect(withLength == start.addingTimeInterval(2700))
        #expect(unknown == start.addingTimeInterval(3600))
        #expect(clipped == day.end)
    }
}
