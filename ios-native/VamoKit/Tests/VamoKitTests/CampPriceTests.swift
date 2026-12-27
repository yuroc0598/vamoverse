import Foundation
import Testing
@testable import VamoKit

struct CampPriceTests {
    private func sent(_ mode: String?, _ price: CampPrice, groups: Int = 1, plain: Bool = true, free: Bool = false, modeChanged: Bool = false) -> CampPriceSent {
        CampPriceSent.choose(savedMode: mode, groups: groups, plain: plain, free: free, price: price, modeChanged: modeChanged)
    }

    private func body(_ sent: CampPriceSent) throws -> [String: Any] {
        let input = EventInput(eventId: "evt_1", title: "Winter Camp", description: nil, audience: "juniors", courtId: nil, locationName: nil, locationNote: nil, schedule: nil,
                               methods: ["venmo"], capacity: 12, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil, refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 50),
                               listed: true, options: [EventInput.Option(id: "eop_1", label: "Whole camp", priceCents: 22500)], waiverBody: nil, pricing: sent.pricing, keepsPrice: sent == .untouched)
        return try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: Any])
    }

    @Test func aNewCampPerDayCostsEveryDay() {
        let perDay = CampPrice(typedCents: 7500, full: false, days: 3)
        #expect(perDay.totalCents == 22500)
        #expect(sent(nil, perDay) == .whole(.init(mode: "per_day", priceCents: 7500)))
        #expect(sent(nil, CampPrice(typedCents: 22500, full: true, days: 3)) == .whole(.init(mode: "full", priceCents: 22500)))
        #expect(CampPrice(typedCents: 6000, full: false, days: 3).totalCents == 18000, "the early price of a camp per day, too")
    }

    @Test func aNewCampWithGroupsNoPriceOrNoneToPaySendsItsGroups() {
        let perDay = CampPrice(typedCents: 7500, full: false, days: 3)
        #expect(sent(nil, perDay, groups: 2) == .groups)
        #expect(sent(nil, perDay, plain: false) == .groups, "an early price, own spots or own days only fit in a group")
        #expect(sent(nil, perDay, free: true) == .groups)
        #expect(sent(nil, CampPrice(typedCents: nil, full: false, days: 3)) == .groups)
    }

    @Test func everyWeekCostsItsOwnDays() {
        #expect(CampPrice(typedCents: 7500, full: false, days: 5).totalCents == 37500)
        #expect(CampPrice(typedCents: 7500, full: false, days: 2).totalCents == 15000)
        #expect(CampPrice(typedCents: 30000, full: true, days: 5).totalCents == 30000)
    }

    @Test func aSavedCampFollowsItsOwnMode() {
        let untouched = CampPrice(typedCents: 22500, full: true, days: 3, savedCents: 22500)
        let edited = CampPrice(typedCents: 24000, full: true, days: 3, savedCents: 22500, edited: true)
        #expect(sent("options", untouched) == .groups && sent("options", edited) == .groups)
        #expect(sent("options", edited, modeChanged: true) == .groups)
        #expect(untouched.totalCents == 22500 && edited.totalCents == 24000)
        for mode in ["full", "per_day"] {
            #expect(sent(mode, untouched) == .untouched)
            #expect(sent(mode, edited) == .whole(.init(mode: "full", priceCents: 24000)))
        }
    }

    @Test func theModeOnlyChangesWhenTheCoachChangesIt() {
        let perDay = CampPrice(typedCents: 7500, full: false, days: 3, savedCents: 22500)
        #expect(sent("per_day", perDay) == .untouched)
        #expect(sent("full", perDay, modeChanged: true) == .whole(.init(mode: "per_day", priceCents: 7500)))
        #expect(CampPrice.shownCents(totalCents: 10000, perDayCents: nil, full: false, days: 3) == 3333)
        #expect(CampPrice.shownCents(totalCents: 10000, perDayCents: nil, full: true, days: 3) == 10000, "back and forth shows the saved price again")
        #expect(CampPrice(typedCents: 3333, full: false, days: 3, savedCents: 10000).totalCents == 10000)
    }

    @Test func aWholeCampMadeFreeOrEmptiedSaysSo() {
        #expect(sent("full", CampPrice(typedCents: 22500, full: true, days: 3, savedCents: 22500), free: true) == .whole(.init(mode: "full", priceCents: 0)))
        #expect(sent("per_day", CampPrice(typedCents: nil, full: false, days: 3, savedCents: 0), free: true) == .untouched)
        #expect(sent("full", CampPrice(typedCents: nil, full: true, days: 3, savedCents: 22500, edited: true)) == .whole(.init(mode: "full", priceCents: 0)))
    }

    @Test func onlyOneKindOfPriceEverGoesOut() throws {
        let groups = try body(.groups), untouched = try body(.untouched)
        #expect(groups["options"] != nil && groups["pricing"] == nil)
        #expect(untouched["options"] == nil && untouched["pricing"] == nil)
        let perDay = try body(.whole(.init(mode: "per_day", priceCents: 7500))), full = try body(.whole(.init(mode: "full", priceCents: 22500)))
        #expect(perDay["options"] == nil && perDay["pricing"] as? NSDictionary == ["mode": "per_day", "pricePerDayCents": 7500])
        #expect(full["options"] == nil && full["pricing"] as? NSDictionary == ["mode": "full", "priceCents": 22500])
    }

    @Test func theCampSaysHowItIsPriced() throws {
        let base = #"{"id":"evt_1","kind":"camp","status":"draft","title":"C","audience":"juniors","timezone":"America/Los_Angeles","methods":[],"refund":{"fullRefundDaysBefore":7,"lateRefundPct":50},"refundSummary":"","listed":true"#
        let perDay = try VamoJSON.decoder().decode(EventView.self, from: Data((base + #","pricing":{"mode":"per_day","pricePerDayCents":7500}}"#).utf8))
        #expect(perDay.pricing == EventView.Pricing(mode: "per_day", pricePerDayCents: 7500))
        #expect(try VamoJSON.decoder().decode(EventView.self, from: Data((base + "}").utf8)).pricing == nil)
    }
}
