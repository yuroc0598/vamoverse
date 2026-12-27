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

    @Test func bringGoesOutAndClearsOnEdit() throws {
        let create = EventInput(title: "Winter Camp", description: nil, audience: "juniors", courtId: nil, locationName: nil,
                                locationNote: nil, bring: "Racquet, water, snack", schedule: nil, methods: [], capacity: 20,
                                ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                                refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 50), listed: true, options: [], waiverBody: nil)
        #expect(try json(create)["bring"] as? String == "Racquet, water, snack")
        let edit = EventInput(eventId: "evt_1", title: "Winter Camp", description: nil, audience: "juniors", courtId: nil, locationName: nil,
                              locationNote: nil, bring: nil, schedule: nil, methods: [], capacity: 20,
                              ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                              refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 50), listed: true, options: [], waiverBody: nil)
        #expect(try json(edit)["bring"] is NSNull)
    }

    @Test func aSavedCampAlwaysSendsTheWholeGroupPrice() {
        #expect(EventInput.Option.savedCampPrice(typedCents: 25500, priceFull: true, groupDays: 3) == 25500)
        #expect(EventInput.Option.savedCampPrice(typedCents: 8500, priceFull: false, groupDays: 3) == 25500)
        #expect(EventInput.Option.savedCampPrice(typedCents: 9000, priceFull: false, groupDays: 3) == 27000)
        #expect(EventInput.Option.savedCampPrice(typedCents: 7500, priceFull: true, groupDays: 1) == 7500)
        #expect(EventInput.Option.savedCampPrice(typedCents: 7500, priceFull: false, groupDays: 1) == 7500)
        #expect(EventInput.Option.savedCampPrice(typedCents: 9000, priceFull: false, groupDays: 0) == 9000)
    }

    @Test func anUntouchedPriceSendsExactlyWhatWasSaved() {
        #expect(EventInput.Option.effectiveCampPrice(typedCents: 3333, priceFull: false, groupDays: 3, savedCents: 10000, edited: false) == 10000)
        #expect(EventInput.Option.effectiveCampPrice(typedCents: 3333, priceFull: false, groupDays: 3, savedCents: 10000, edited: true) == 9999)
        #expect(EventInput.Option.effectiveCampPrice(typedCents: 25500, priceFull: true, groupDays: 3, savedCents: 25500, edited: false) == 25500)
        #expect(EventInput.Option.effectiveCampPrice(typedCents: 9000, priceFull: false, groupDays: 3, savedCents: nil, edited: false) == 27000)
    }

    @Test func anOldAnswerWithoutBringStillReads() throws {
        let base = #"{"id":"evt_1","kind":"camp","status":"draft","title":"C","audience":"juniors","timezone":"America/Los_Angeles","methods":[],"refund":{"fullRefundDaysBefore":7,"lateRefundPct":50},"refundSummary":"","listed":true}"#
        let old = try VamoJSON.decoder().decode(EventView.self, from: Data(base.utf8))
        #expect(old.bring == nil)
        let withBring = try VamoJSON.decoder().decode(EventView.self, from: Data(base.replacingOccurrences(of: #""listed":true}"#, with: #""listed":true,"bring":"Racquet"}"#).utf8))
        #expect(withBring.bring == "Racquet")
    }
}
