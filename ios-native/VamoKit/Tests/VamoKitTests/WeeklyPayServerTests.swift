import Foundation
import Testing
@testable import VamoKit

struct WeeklyPayServerTests {
    struct DatePrice: Decodable, Sendable {
        let startsAt: Date
        let priceCents: Int
    }

    struct Row: Decodable, Sendable, CustomTestStringConvertible {
        let windowHours: Int
        let priceCents: Int
        let lateFeePct: Int
        let playerCount: Int
        let firstNear: Bool
        let datePrices: [DatePrice]
        let timeZone: String
        let method: String
        let sentence: String
        var testDescription: String { "\(method) \(windowHours) h, \(lateFeePct)%, \(priceCents), near \(firstNear)" }
    }

    private struct Sample: Decodable {
        let rows: [Row]
    }

    private static let sample: Sample = {
        let file = Bundle.module.url(forResource: "V1", withExtension: nil)!.appending(path: "v1-weekly-pay.json")
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try! decoder.decode(Sample.self, from: Data(contentsOf: file))
    }()

    @Test func theSampleHoldsEveryKind() {
        let rows = Self.sample.rows
        #expect(Set(rows.map(\.method)) == ["card", "venmo", "cash"])
        #expect(Set(rows.map(\.windowHours)) == [0, 24, 48])
        #expect(Set(rows.map(\.lateFeePct)) == [0, 50, 100])
        #expect(rows.count == 162)
    }

    @Test(arguments: sample.rows) func theAppSaysTheServersSentence(row: Row) {
        let dates = row.datePrices.sorted { $0.startsAt < $1.startsAt }
        let late = WeeklyPayCopy.lateCents(priceCents: row.priceCents, lateFeePct: row.lateFeePct)
        let perDate = WeeklyPayCopy.lateFeeList(dates: dates.map { ($0.startsAt, $0.priceCents) }, lateFeePct: row.lateFeePct, timeZone: row.timeZone)
        let said: String
        if row.method == "card" {
            said = WeeklyPayCopy.cardCopy(windowHours: row.windowHours, lateCents: late, unitCents: row.priceCents, hasCardFee: true, players: row.playerCount, firstTooLate: row.firstNear, perDateFees: perDate)
        } else if row.method == "cash" {
            said = SeriesAcceptCopy.cancelTermsLine(windowHours: row.windowHours, lateCents: late, unitCents: row.priceCents, firstWithinWindow: row.firstNear, players: row.playerCount, perDateFees: perDate)
        } else {
            said = WeeklyPayCopy.venmoCopy(windowHours: row.windowHours, lateCents: late, unitCents: row.priceCents, coach: "Alex", players: row.playerCount, firstTooLate: row.firstNear, perDateFees: perDate)
        }
        #expect(said == row.sentence)
    }

    @Test func theUnevenShareNamesNoAmount() {
        #expect(WeeklyPayCopy.unevenShareLine(lateCents: 3000, unitCents: 6000) == "the late fee is half its price")
        #expect(WeeklyPayCopy.unevenShareLine(lateCents: 6000, unitCents: 6000) == "the late fee is its full price")
        #expect(WeeklyPayCopy.unevenShareLine(lateCents: 2400, unitCents: 6000) == "the late fee is 40% of its price")
    }
}
