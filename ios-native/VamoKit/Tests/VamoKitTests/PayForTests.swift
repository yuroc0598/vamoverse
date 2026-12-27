import Foundation
import Testing
@testable import VamoKit

struct PayForTests {
    static let noah = LateFeeCancelTests.money.replacingOccurrences(of: "\"paidCents\":0", with: "\"paidCents\":15000")

    static func quote(_ key: String) throws -> CancelQuote {
        try VamoJSON.decoder().decode(CancelQuote.self, from: Data("""
            {"version":"v1","together":null,"players":[
              {"playerId":"ply_noah","name":"Noah Kim","\(key)":"one","money":\(noah)},
              {"playerId":"ply_leo","name":"Leo Kim","\(key)":"two","money":\(LateFeeCancelTests.money)}]}
            """.utf8))
    }

    static let order = OrderSummary(id: "ord_1", totalCents: 30000, totalText: "$300", playersText: "Noah and Leo")

    @Test func onlyTheChildrenWhoAreStillOpenAreOnTheSheet() throws {
        let leo = PayFor(ids: ["two"], playersText: "Leo")
        #expect(try leo.players(Self.quote("registrationId")).map(\.name) == ["Leo Kim"])
        #expect(try leo.players(Self.quote("bookingId")).map(\.name) == ["Leo Kim"])
        #expect(try leo.players(Self.quote("bookingId")).reduce(0) { $0 + $1.money.paidCents } == 0)
        #expect(leo.players(nil).isEmpty)
    }

    @Test func aRowOfOneChildSaysWhenItOpensTheBillOfTwo() {
        let both = PayFor(ids: ["one", "two"], playersText: "Noah and Leo")
        #expect(both.title("Winter Junior Camp · Leo", item: "Winter Junior Camp", covers: ["two"]) == "Winter Junior Camp · Noah and Leo")
        #expect(both.title("Winter Junior Camp · Noah and Leo", item: "Winter Junior Camp", covers: ["one", "two"]) == "Winter Junior Camp · Noah and Leo")
        #expect(PayFor(ids: ["two"], playersText: "Leo").title("Leo’s group lesson", item: "Group lesson", covers: ["two"]) == "Leo’s group lesson")
        #expect(both.title("Winter Junior Camp", item: "Winter Junior Camp", covers: nil) == "Winter Junior Camp")
    }

    @Test func theLineAboveThePayButtonNamesWhoAndHowMuchIsOpen() throws {
        let leo = PayFor(ids: ["two"], playersText: "Leo")
        #expect(PayWords.line(Self.order, payFor: leo, how: nil, balanceCents: 15000) == "Leo · $150")
        #expect(PayWords.line(Self.order, payFor: leo, how: nil, balanceCents: 0) == "Noah and Leo · $300")
        #expect(PayWords.line(Self.order, payFor: nil, how: nil, balanceCents: 15000) == "Noah and Leo · $300")
        #expect(PayWords.line(nil, payFor: leo, how: nil, balanceCents: 15000) == nil)
    }

    @Test func aReportedSharedPaymentLeavesItsLineToTheSentNote() {
        let leo = PayFor(ids: ["two"], playersText: "Leo")
        func sent(_ cents: Int) -> HowToPay {
            HowToPay(sentLabel: nil, method: "venmo", payNow: false, amountCents: cents, amountText: "$", note: "", payeeName: "Alex",
                     venmo: nil, zelle: nil, cash: false,
                     sent: HowToPay.Sent(method: "venmo", at: Date(timeIntervalSince1970: 0), amountCents: cents, backCents: 0),
                     notReceivedAt: nil, canMarkSent: false)
        }
        #expect(PayWords.line(Self.order, payFor: leo, how: sent(15000), balanceCents: 0, reported: true) == nil)
        #expect(PayWords.line(Self.order, payFor: leo, how: sent(15000), balanceCents: 0) == "Leo · $150")
        #expect(PayWords.line(Self.order, payFor: leo, how: sent(15000), balanceCents: 15000, reported: true) == "Leo · $150")
        let solo = OrderSummary(id: "ord_2", totalCents: 15000, totalText: "$150", playersText: "Leo")
        #expect(PayWords.line(solo, payFor: leo, how: sent(15000), balanceCents: 0, reported: true) == "Leo · $150")
        let fourDates = OrderSummary(id: "ord_3", totalCents: 16000, totalText: "$160", playersText: "Leo")
        #expect(PayWords.line(fourDates, payFor: leo, how: sent(4000), balanceCents: 0, reported: true) == nil)
    }
}
