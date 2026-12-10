import Foundation
import Testing
@testable import VamoKit

struct EventFormCampTests {
    private func json<T: Encodable>(_ value: T) throws -> NSDictionary { try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? NSDictionary) }

    @Test func aCampCreateKeepsTheShortFormPayloadContract() throws {
        let input = EventInput(
            eventId: nil, kind: "camp", title: "Winter Camp", description: nil,
            audience: "juniors", courtId: nil, locationName: "Mitchell Park", locationNote: nil,
            schedule: EventInput.Schedule(startDate: "2026-12-21", endDate: "2026-12-23", weekdays: [1, 2, 3, 4, 5], startTime: "09:00", endTime: "12:00"),
            methods: ["card"], capacity: 20, ageMin: 8, ageMax: 14, level: nil,
            signupDeadline: nil, refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 50), listed: true,
            options: [EventInput.Option(label: "Whole camp", priceCents: 8500)], waiverBody: nil)
        let body = try json(input)
        #expect(body["kind"] as? String == "camp")
        #expect(body["title"] as? String == "Winter Camp")
        #expect(body["audience"] as? String == "juniors")
        #expect(body["locationName"] as? String == "Mitchell Park")
        #expect(body["capacity"] as? Int == 20)
        #expect(body["ageMin"] as? Int == 8 && body["ageMax"] as? Int == 14)
        let schedule = try #require(body["schedule"] as? NSDictionary)
        #expect(schedule["startDate"] as? String == "2026-12-21" && schedule["endDate"] as? String == "2026-12-23")
        #expect(schedule["startTime"] as? String == "09:00" && schedule["endTime"] as? String == "12:00")
        #expect((schedule["weekdays"] as? NSArray)?.count == 5)
        let options = try #require(body["options"] as? NSArray)
        #expect(options.count == 1)
        let option = try #require(options.firstObject as? NSDictionary)
        #expect(option["label"] as? String == "Whole camp" && option["priceCents"] as? Int == 8500)
        let refund = try #require(body["refund"] as? NSDictionary)
        #expect(refund["fullRefundDaysBefore"] as? Int == 7 && refund["lateRefundPct"] as? Int == 50)
        #expect(body["listed"] as? Bool == true)
    }

    @Test func anEmptyGroupCapacityKeepsTheKeepLimitSoTheServerLeavesItAlone() throws {
        let kept = try json(EventInput.Option(label: "Whole camp", priceCents: 8500, capacity: .keep))
        #expect(kept["capacity"] == nil)
        let unlimited = try json(EventInput.Option(label: "Whole camp", priceCents: 8500, capacity: .unlimited))
        #expect(unlimited["capacity"] is NSNull)
        let spots = try json(EventInput.Option(label: "Whole camp", priceCents: 8500, capacity: .spots(12)))
        #expect(spots["capacity"] as? Int == 12)
    }
}
