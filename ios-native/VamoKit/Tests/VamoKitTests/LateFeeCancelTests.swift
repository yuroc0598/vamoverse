import Foundation
import Testing
@testable import VamoKit

struct LateFeeCancelTests {
    static let back = #"{"totalCents":15000,"lines":[{"way":"off_bill","method":null,"priceCents":15000,"cardFeeCents":0,"lessons":0}]}"#
    static let money = #"{"freeUntil":"2026-12-14T17:00:00.000Z","freeBecause":null,"paidCents":0,"owedCents":30000,"lateFeeCents":15000,"cardFeeKeptCents":0,"prepaidUsed":false,"back":\#(back),"windowHours":168,"feePercent":50,"started":false,"remainingBillCents":15000}"#

    @Test func whatChangedNamesTheNewFee() throws {
        let old = try VamoJSON.decoder().decode(CancelMoney.self, from: Data("""
            {"freeUntil":"2026-12-14T17:00:00.000Z","freeBecause":"rule","paidCents":0,"lateFeeCents":0,"cardFeeKeptCents":0,"prepaidUsed":false,"back":{"totalCents":0,"lines":[]},"windowHours":168,"feePercent":50,"started":false,"remainingBillCents":null}
            """.utf8))
        let fresh = try VamoJSON.decoder().decode(CancelMoney.self, from: Data(Self.money.utf8))
        let line = MoveWhatChanged.line(old: old, fresh: fresh, kind: "camp", timeZone: "America/Los_Angeles")
        #expect(line == "Free cancelling ended Mon, Dec 14 at 9 AM. Nothing was cancelled. The late fee is now $150.")
    }

    @Test func feeFieldsDecode() throws {        let quote = try VamoJSON.decoder().decode(CancelQuote.self, from: Data("""
            {"version":"v9","together":null,"players":[
              {"playerId":"ply_noah","name":"Noah Kim","registrationId":"reg_1",
               "feeLines":[{"dayId":"day_1","day":"Dec 21","feeCents":3750}],"money":\(Self.money)}]}
            """.utf8))
        #expect(quote.players[0].money.owedCents == 30000)
        #expect(quote.players[0].feeLines?.count == 1)
        #expect(quote.players[0].feeLines?[0].feeCents == 3750)
    }

    @Test func unpaidLateWholeShowsFourSums() throws {
        let quote = try VamoJSON.decoder().decode(CancelQuote.self, from: Data("""
            {"version":"v9","together":null,"players":[
              {"playerId":"ply_noah","name":"Noah Kim","registrationId":"reg_1","money":\(Self.money)}]}
            """.utf8))
        let q = CampWholeCancel.question(money: quote.players[0].money, coachFirst: "Alex", timeZone: "America/Los_Angeles", tournament: false, forLabel: "Dec 21 and Dec 23", takesCards: true)
        #expect(q.rule.contains("Alex keeps half of the price."))
        #expect(q.lines.count == 4)
        #expect(q.lines[0].label == "For Dec 21 and Dec 23")
        #expect(q.lines[0].value == "$300")
        #expect(q.lines[1] == MoveCancelLine(label: "Late fee", value: "$150"))
        #expect(q.lines[2] == MoveCancelLine(label: "Comes off your bill", value: "$150"))
        #expect(q.lines[3] == MoveCancelLine(label: "Remaining camp bill", value: "$150 before card fee"))
        #expect(q.button == "Cancel with a $150 late fee")
    }

    @Test func noCardFeeTailWithoutCards() throws {
        let quote = try VamoJSON.decoder().decode(CancelQuote.self, from: Data("""
            {"version":"v9","together":null,"players":[
              {"playerId":"ply_noah","name":"Noah Kim","registrationId":"reg_1","money":\(Self.money)}]}
            """.utf8))
        let q = CampWholeCancel.question(money: quote.players[0].money, coachFirst: "Alex", timeZone: "America/Los_Angeles", tournament: false, forLabel: "Dec 21 and Dec 23", takesCards: false)
        #expect(q.lines[3].value == "$150")
    }

    @Test func titlesAndToast() {
        #expect(CampWholeCancel.title(playerCount: 1, firstName: "Noah") == "Cancel Noah’s sign-up?")
        #expect(CampWholeCancel.titleBoth(names: ["Noah", "Leo"]) == "Cancel Noah and Leo’s sign-up?")
        #expect(CampWholeCancel.doneToast(name: nil, others: [], coachFirst: "Alex", leftToPayCents: 15000) == "Cancelled. $150 is left to pay. Alex is told.")
        #expect(CampWholeCancel.doneToast(name: "Noah", others: ["Leo"], coachFirst: "Alex", leftToPayCents: 22500) == "Noah’s sign-up cancelled. Leo is still signed up. $225 is left to pay. Alex is told.")
        #expect(CampWholeCancel.doneToast(name: nil, others: [], coachFirst: "Alex") == "Cancelled. Alex is told.")
    }

    @Test func signupTermsCardHalf() {
        let terms = CampSignupTermsData(fullRefundDaysBefore: 7, lateRefundPct: 50, timeZone: "America/Los_Angeles", coachFirst: "Alex",
                                        children: [CampSignupTermsChild(name: "Noah Kim", priceCents: 30000, firstStart: Date(timeIntervalSince1970: 1797814800))])
        let lines = CampSignupTerms.box(terms: terms, method: "card", now: Date(timeIntervalSince1970: 1797123600))
        #expect(lines?.count == 1)
        #expect(lines?[0].contains("Your card is charged now.") == true)
        #expect(lines?[0].contains("half the price comes back: $150, without the card fee.") == true)
        #expect(lines?[0].contains("when the camp starts, nothing comes back.") == true)
    }

    @Test func signupTermsVenmoTail() {
        let terms = CampSignupTermsData(fullRefundDaysBefore: 7, lateRefundPct: 50, timeZone: "America/Los_Angeles", coachFirst: "Alex",
                                        children: [CampSignupTermsChild(name: "Noah Kim", priceCents: 30000, firstStart: Date(timeIntervalSince1970: 1797814800))])
        let lines = CampSignupTerms.box(terms: terms, method: "venmo", now: Date(timeIntervalSince1970: 1797123600))
        #expect(lines?[0].contains("Alex sends half the price back: $150.") == true)
        #expect(lines?[0].contains("you owe the late fee: $150, and $300 once the camp has started.") == true)
    }

    @Test func signupTermsTwoChildrenSum() {
        let start = Date(timeIntervalSince1970: 1797814800)
        let terms = CampSignupTermsData(fullRefundDaysBefore: 7, lateRefundPct: 50, timeZone: "America/Los_Angeles", coachFirst: "Alex",
                                        children: [CampSignupTermsChild(name: "Noah Kim", priceCents: 30000, firstStart: start),
                                                   CampSignupTermsChild(name: "Mia Kim", priceCents: 30000, firstStart: start)])
        let card = CampSignupTerms.box(terms: terms, method: "card", now: Date(timeIntervalSince1970: 1797123600))
        #expect(card?.count == 1)
        #expect(card?[0].contains("half the price comes back: $300, without the card fee.") == true)
        let venmo = CampSignupTerms.box(terms: terms, method: "venmo", now: Date(timeIntervalSince1970: 1797123600))
        #expect(venmo?[0].contains("you owe the late fee: $300, and $600 once the camp has started.") == true)
    }

    @Test func signupTermsLateDropsAfterThat() {
        let terms = CampSignupTermsData(fullRefundDaysBefore: 7, lateRefundPct: 50, timeZone: "America/Los_Angeles", coachFirst: "Alex",
                                        children: [CampSignupTermsChild(name: "Noah Kim", priceCents: 30000, firstStart: Date(timeIntervalSince1970: 1797814800))])
        let lines = CampSignupTerms.box(terms: terms, method: "card", now: Date(timeIntervalSince1970: 1797300000))
        #expect(lines?[0].contains("after that") == false)
        #expect(lines?[0].contains("After that") == false)
        #expect(lines?[0].contains("when the camp starts, half the price comes back: $150, without the card fee.") == true)
    }
}
