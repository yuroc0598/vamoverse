import Foundation
import Testing
@testable import VamoKit

struct BlockUntilDatesTests {
    private let zone = "America/Los_Angeles"

    private func instant(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso) ?? Date(timeIntervalSince1970: 0) }

    @Test func aCivilDateRoundTripsThroughItsProviderLocalStartOfDayOnOrdinaryFoldAndGapDays() {
        let dates = ["2027-06-10", "2027-11-07", "2027-03-14"]
        var back: [String?] = []
        for date in dates {
            let start = BlockUntilDates.instant(of: date, timeZoneId: zone)
            back.append(start.flatMap { BlockUntilDates.civil(of: $0, timeZoneId: zone) })
        }
        #expect(back == ["2027-06-10", "2027-11-07", "2027-03-14"])
    }

    @Test func aPickedInstantIsReadInTheProviderZoneNotUTC() {
        let lateEvening = instant("2027-03-10T03:30:00Z")
        let earlyMorning = instant("2027-03-10T15:00:00Z")
        let late = BlockUntilDates.civil(of: lateEvening, timeZoneId: zone)
        let early = BlockUntilDates.civil(of: earlyMorning, timeZoneId: zone)
        let other = BlockUntilDates.civil(of: lateEvening, timeZoneId: "Asia/Tokyo")
        #expect(late == "2027-03-09")
        #expect(early == "2027-03-10")
        #expect(other == "2027-03-10")
    }

    @Test func anUnknownZoneOrDateGivesNothing() {
        let noZone = BlockUntilDates.civil(of: Date(), timeZoneId: "Not/AZone")
        let noDate = BlockUntilDates.instant(of: "2027-13-40", timeZoneId: zone)
        let noInstant = BlockUntilDates.instant(of: "2027-06-10", timeZoneId: "Not/AZone")
        #expect(noZone == nil)
        #expect(noDate == nil)
        #expect(noInstant == nil)
    }
}
