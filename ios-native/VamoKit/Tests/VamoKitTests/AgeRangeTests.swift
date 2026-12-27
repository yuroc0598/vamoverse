import Foundation
import Testing
@testable import VamoKit

struct AgeRangeTests {
    private static func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func boundsSpanOneToEighteenPlus() {
        #expect(AgeRange.min == 1)
        #expect(AgeRange.max == 18)
    }

    @Test func labelsMatchTheMock() {
        #expect(AgeRange.label(lo: nil, hi: nil) == "All ages")
        #expect(AgeRange.label(lo: 1, hi: 18) == "All ages")
        #expect(AgeRange.label(lo: 5, hi: 18) == "5–18+")
        #expect(AgeRange.label(lo: 18, hi: 18) == "18+")
        #expect(AgeRange.label(lo: 9, hi: 9) == "9")
        #expect(AgeRange.label(lo: 6, hi: 18) == "6–18+")
        #expect(AgeRange.label(lo: 6, hi: 9) == "6–9")
    }

    @Test func audienceDerivesWithEighteenPlusAsNoUpperBound() {
        #expect(AgeRange.audience(lo: nil, hi: nil, fallback: "adults") == "adults")
        #expect(AgeRange.audience(lo: 18, hi: 18, fallback: "all") == "adults")
        #expect(AgeRange.audience(lo: 6, hi: 9, fallback: "adults") == "juniors")
        #expect(AgeRange.audience(lo: 5, hi: 18, fallback: "adults") == "all")
        #expect(AgeRange.audience(lo: 10, hi: 18, fallback: "juniors") == "all")
    }

    @Test func movesClampAndNeverCross() {
        #expect(AgeRange.moved(lo: 6, hi: 12, which: .lo, to: 20) == (12, 12))
        #expect(AgeRange.moved(lo: 6, hi: 12, which: .hi, to: 2) == (6, 6))
        #expect(AgeRange.moved(lo: 6, hi: 12, which: .lo, to: 8) == (8, 12))
    }

    @Test func offeringInputCarriesAgesAlongsideTheDerivedAudience() throws {
        var input = OfferingInput(kind: "group", title: "Clinic", description: nil, discipline: nil, audience: "juniors",
            capacity: 8, priceCents: 4000, methods: [], cardTiming: nil, acceptsCredits: false,
            levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public", courtId: nil,
            locationName: nil, locationNote: nil, startDate: "2026-12-20", startTime: "18:00",
            durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: [6], repeatEveryWeeks: 1, endDate: nil,
            ageMin: 6, ageMax: 9)
        #expect((try Self.object(input))["ageMin"] as? Int == 6)
        #expect((try Self.object(input))["ageMax"] as? Int == 9)
        #expect((try Self.object(input))["audience"] as? String == "juniors")
        input.ageMin = nil
        input.ageMax = nil
        let bare = try Self.object(input)
        #expect(bare["ageMin"] == nil && bare["ageMax"] == nil)
        #expect(bare["audience"] as? String == "juniors")
    }

    @Test func offeringDecodesWithoutAgeKeys() throws {
        let offering = try JSONDecoder().decode(Offering.self, from: Data("""
        {"id":"off_1","kind":"group","title":"Clinic","audience":"adults","capacity":8,"priceCents":4000,
         "methods":[],"acceptsCredits":false,"visibility":"public","timezone":"America/Los_Angeles",
         "startDate":"2026-12-20","startTime":"18:00","durationMinutes":60,"slotsPerDay":1,
         "repeatEveryWeeks":1,"status":"active"}
        """.utf8))
        #expect(offering.ageMin == nil && offering.ageMax == nil && offering.audience == "adults")
    }
}
