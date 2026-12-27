import Testing
import Foundation
@testable import VamoKit

struct CoachRatesTests {
    private func settings(coaching: Bool = true, hitting: Bool = false, rates: [String: Int?] = [:], minutes: [String: Int?] = [:]) throws -> ProviderSettings {
        let json = """
        {"id":"pr","slug":"s","displayName":"d","offersCoaching":\(coaching),"offersHitting":\(hitting),\
        "timezone":"America/Los_Angeles",\
        "ratePrivateCents":\(num(rates["private"] ?? nil)),"rateSemiPrivateCents":\(num(rates["semi_private"] ?? nil)),\
        "rateGroupCents":\(num(rates["group"] ?? nil)),"rateHittingCents":\(num(rates["hitting"] ?? nil)),\
        "privateMinutes":\(num(minutes["private"] ?? nil)),"hittingMinutes":\(num(minutes["hitting"] ?? nil)),\
        "cancelWindowHours":24,"lateCancelFeePct":50,"noShowFeePct":100,"listed":true,\
        "chargesEnabled":true,"payoutsEnabled":true,"safetyStatus":"ok",\
        "payHow":{"venmoHandle":null,"venmoQr":null,"zelleQr":null,"zelleContact":null,"methodChoices":[]},"showCredentials":null,"showUpcoming":null}
        """
        return try JSONDecoder().decode(ProviderSettings.self, from: Data(json.utf8))
    }

    private func num(_ value: Int?) -> String { value.map(String.init) ?? "null" }

    @Test func ratesFollowWhatTheCoachOffers() throws {
        let coaching = try settings(rates: ["private": 9000, "semi_private": 5500, "group": nil])
        #expect(CoachRates.rates(coaching).map(\.kind) == ["private", "semi_private", "group"])
        let hitting = try settings(coaching: false, hitting: true, rates: ["hitting": 6000], minutes: ["hitting": 90])
        #expect(CoachRates.rates(hitting).map(\.kind) == ["hitting"])
        #expect(CoachRates.rates(hitting).first?.minutes == 90)
    }

    @Test func titlesMatchTheWeb() throws {
        let s = try settings(rates: ["private": 9000, "semi_private": 5500, "group": 4000], minutes: ["private": 60])
        let titles = CoachRates.rates(s).map(CoachRates.title)
        #expect(titles == ["Private 60 min", "Group · 2 players", "Group lesson"])
        let bare = try settings()
        #expect(CoachRates.title(CoachRates.rates(bare)[0]) == "Private lesson")
        let hit = try settings(coaching: false, hitting: true, minutes: ["hitting": 90])
        #expect(CoachRates.title(CoachRates.rates(hit)[0]) == "Paid hitting 90 min")
    }

    @Test func valuesSayPerPlayerForGroups() throws {
        let s = try settings(rates: ["private": 9000, "semi_private": 5500, "group": 4000])
        let values = CoachRates.rates(s).map(CoachRates.value)
        #expect(values == ["$90", "$55 per player", "$40 per player"])
    }

    @Test func fieldsAreTheSingleWireKeys() {
        #expect(CoachRates.field("private") == "ratePrivateCents")
        #expect(CoachRates.field("semi_private") == "rateSemiPrivateCents")
        #expect(CoachRates.field("group") == "rateGroupCents")
        #expect(CoachRates.field("hitting") == "rateHittingCents")
    }

    @Test func parseKeepsDigitsAndCapsAtOneThousand() {
        #expect(CoachRates.problem("") == CoachRates.needPrice)
        #expect(CoachRates.problem("0") == CoachRates.needPrice)
        #expect(CoachRates.problem("90") == nil && CoachRates.cents("90") == 9000)
        #expect(CoachRates.problem("9000000") == CoachRates.tooHigh)
        #expect(CoachRates.cents("9000000") == nil)
        #expect(CoachRates.problem("99999999999999999999") == CoachRates.tooHigh)
        #expect(CoachRates.problem("1000") == nil)
        #expect(CoachRates.problem("1001") == CoachRates.tooHigh)
    }

    @Test func inputSendsOneKeyAndNullRemoves() {
        #expect(CoachRates.json(CoachRateInput(field: "ratePrivateCents", cents: 9500)) == #"{"ratePrivateCents":9500}"#)
        #expect(CoachRates.json(CoachRateInput(field: "rateGroupCents", cents: nil)) == #"{"rateGroupCents":null}"#)
    }

    @Test func cancelNoteHasAnAnytimeVariant() {
        #expect(CoachRates.cancelNote(hours: 0) == "Free to cancel any time before start. Change this in Settings, under Cancellation rules.")
        #expect(CoachRates.cancelNote(hours: 24) == "Free to cancel until 24 hours before. Change this in Settings, under Cancellation rules.")
    }

    @Test func parseTakesDecimalsLikeTheWeb() {
        #expect(CoachRates.cents("62.50") == 6250)
        #expect(CoachRates.cents("62.5") == 6250)
        #expect(CoachRates.cents("62") == 6200)
        #expect(CoachRates.cents(" 62.50 ") == 6250)
        #expect(CoachRates.problem("62.555") == CoachRates.needPrice)
        #expect(CoachRates.problem("1000.00") == nil)
        #expect(CoachRates.problem("1000.01") == CoachRates.tooHigh)
    }

    @Test func parseCoversTheWebCasesThereAndBack() {
        #expect(CoachRates.parseCents("62.50") == 6250)
        #expect(CoachRates.parseCents("62.5") == 6250)
        #expect(CoachRates.parseCents("62") == 6200)
        #expect(CoachRates.parseCents("0.99") == 99)
        #expect(CoachRates.parseCents("") == nil)
        #expect(CoachRates.parseCents("1,200") == nil)
        #expect(CoachRates.parseCents("62,50") == nil)
        for cents in [99, 6200, 6250] {
            #expect(CoachRates.parseCents(CoachRates.fill(cents)) == cents)
        }
    }

    @Test func fillRoundTripsThroughParse() {
        #expect(CoachRates.fill(6250) == "62.5")
        #expect(CoachRates.fill(6200) == "62")
        #expect(CoachRates.fill(6205) == "62.05")
        for cents in [1, 99, 105, 6250, 99999, 100000] {
            #expect(CoachRates.cents(CoachRates.fill(cents)) == cents)
        }
    }
}
