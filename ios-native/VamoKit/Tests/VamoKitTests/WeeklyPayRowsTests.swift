import Foundation
import Testing
@testable import VamoKit

struct WeeklyPayRowsTests {
    struct FixtureDate: Decodable, Sendable {
        let sessionId: String?
        let startsAt: Date
        let priceCents: Int
        let feeCents: Int
        let chargeAt: Date?
        let status: String
    }

    struct FixturePlayer: Decodable, Sendable {
        let playerId: String
        let name: String
        let dates: [FixtureDate]
    }

    struct FixtureRow: Decodable, Sendable {
        let left: String
        let right: String
    }

    struct FixtureCase: Decodable, Sendable, CustomTestStringConvertible {
        let name: String
        let players: [FixturePlayer]
        let pickedIds: [String]
        let family: [[String]]
        let card: Bool
        let windowHours: Int
        let timeZone: String
        let totalCents: Int
        let expected: [FixtureRow]
        var testDescription: String { name }
    }

    private struct Sample: Decodable {
        let rows: [FixtureCase]
    }

    private static let sample: Sample = {
        let file = Bundle.module.url(forResource: "V1", withExtension: nil)!.appending(path: "v1-weekly-rows.json")
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try! decoder.decode(Sample.self, from: Data(contentsOf: file))
    }()

    private static func cents(_ right: String) -> Int? {
        guard right.hasPrefix("$") else { return nil }
        let num = right.dropFirst().prefix { $0.isNumber || $0 == "." || $0 == "," }.replacingOccurrences(of: ",", with: "")
        if num.contains(".") { return Int(num.replacingOccurrences(of: ".", with: "")) }
        return (Int(num) ?? 0) * 100
    }

    @Test func theSampleHoldsEveryKind() {
        #expect(Set(Self.sample.rows.map(\.name)) == ["oneChildCard", "oneChildVenmo", "oneChildCash", "twoChildrenCard", "twoChildrenVenmo", "alreadyBooked", "waitlist", "differentPrices", "pastCutoff", "pastCutoff48", "oneBooksADate"])
    }

    @Test(arguments: sample.rows) func theRowsMatchTheWebsiteAndAddUpToTheTotal(row: FixtureCase) {
        let kids = row.players.map { player in
            OrderQuote.Kid(playerId: player.playerId, name: player.name, status: nil, reason: nil, lessons: 0,
                           dates: player.dates.map { OrderQuote.QuoteDate(sessionId: $0.sessionId, startsAt: $0.startsAt, priceCents: $0.priceCents, status: $0.status, feeCents: $0.feeCents, chargeAt: $0.chargeAt) })
        }
        let familyFirst = Dictionary(uniqueKeysWithValues: row.family.compactMap { $0.count == 2 ? ($0[0], $0[1]) : nil })
        let got = WeeklyPayCopy.payRows(players: kids, pickedIds: row.pickedIds, familyFirst: familyFirst, card: row.card, windowHours: row.windowHours, timeZone: row.timeZone)
        #expect(got.count == row.expected.count)
        for (mine, theirs) in zip(got, row.expected) {
            #expect(mine.right == theirs.right)
            #expect(mine.left == theirs.left.replacingOccurrences(of: #"^[A-Z][a-z]{2}, "#, with: "", options: .regularExpression))
        }
        #expect(got.compactMap { Self.cents($0.right) }.reduce(0, +) == row.totalCents)
    }
}
