import Foundation
import Testing
@testable import VamoKit

struct OncePayNoteServerTests {
    struct Row: Decodable, Sendable, CustomTestStringConvertible {
        let windowHours: Int
        let lateFeePct: Int
        let priceCents: Int
        let cardFeeCents: Int
        let timing: String
        let secondsBefore: Double
        let method: String
        let sentence: String
        var testDescription: String { "\(method) \(timing) \(windowHours) h, \(lateFeePct)%, \(priceCents), \(Int(secondsBefore)) s before" }
    }

    private struct Sample: Decodable {
        let startsAt: Date
        let rows: [Row]
    }

    private static let sample: Sample = {
        let file = Bundle.module.url(forResource: "V1", withExtension: nil)!.appending(path: "v1-once-pay.json")
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try! decoder.decode(Sample.self, from: Data(contentsOf: file))
    }()

    @Test func theSampleHoldsEveryKind() {
        let rows = Self.sample.rows
        #expect(Set(rows.map(\.method)) == ["card", "venmo", "zelle", "cash"])
        #expect(Set(rows.filter { $0.method == "card" }.map(\.timing)) == ["at_booking", "day_before", "after_session"])
        #expect(rows.count == 64)
    }

    @Test(arguments: sample.rows) func theAppSaysTheServersSentence(row: Row) {
        let said = OncePayNote.note(
            windowHours: row.windowHours, startsAt: Self.sample.startsAt, baseCents: row.priceCents, lateFeePct: row.lateFeePct,
            cardFeeCents: row.cardFeeCents, totalCents: row.priceCents + row.cardFeeCents, timing: row.timing, method: row.method,
            coach: "Alex", timeZone: "America/Los_Angeles", now: Self.sample.startsAt.addingTimeInterval(-row.secondsBefore)
        )
        #expect(said?.replacingOccurrences(of: "\u{202f}", with: " ") == row.sentence)
    }
}
