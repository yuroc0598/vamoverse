import Foundation
import Testing
@testable import VamoKit

struct SentConfirmCopyTests {
    @Test func theReportDialogCopyMatchesTheMock() {
        #expect(SentConfirmCopy.title == "Report a payment?")
        #expect(SentConfirmCopy.confirm == "Report payment sent")
        #expect(SentConfirmCopy.back == "Back")
        #expect(SentConfirmCopy.message(amount: "$25", coachName: "Alex") == "No money moves here. Only report what you already sent.")
        #expect(SentConfirmCopy.question(amount: "$300", coachFirst: "Alex", methodLabel: nil, item: "Winter Junior Camp · Noah and Leo") == "Report $300 sent to Alex for Winter Junior Camp · Noah and Leo?")
        #expect(SentConfirmCopy.question(amount: "$60", coachFirst: "Alex", methodLabel: "Venmo", item: "Leo’s lesson") == "Report $60 sent by Venmo to Alex for Leo’s lesson?")
        #expect(SentConfirmCopy.changedAmount("$250") == "The amount changed to $250. Nothing was reported. Review it again.")
        #expect(SentConfirmCopy.nothingOwed == "Nothing is owed any more. Nothing was reported.")
    }
}

struct MoneyAskCopyTests {
    @Test func gotItAskNamesAmountPayerWayBillAndDay() {
        #expect(GotItCopy.question(amount: "$35", payerFirst: "Dave", item: "Leo’s private lesson", method: "venmo", day: "Thu, Dec 3") == "Received $35 from Dave by Venmo for Leo’s private lesson, Thu, Dec 3?")
        #expect(GotItCopy.question(amount: "$90", payerFirst: "Maya", item: "Private lesson", method: nil, day: "Fri, Dec 4") == "Received $90 from Maya for a private lesson, Fri, Dec 4?")
        #expect(GotItCopy.question(amount: "$25", payerFirst: "Maya", item: "Cardio Tennis", method: nil, day: "Fri, Dec 4") == "Received $25 from Maya for Cardio Tennis, Fri, Dec 4?")
        #expect(GotItCopy.question(amount: "$90", payerFirst: "Maya", item: "Private lesson", method: "cash", day: "Fri, Dec 4") == "Received $90 from Maya in cash for a private lesson, Fri, Dec 4?")
        #expect(GotItCopy.question(amount: "$90", payerFirst: "Maya", item: "Private lesson", method: "card", day: "Fri, Dec 4") == "Received $90 from Maya for a private lesson, Fri, Dec 4?")
        #expect(GotItCopy.message == "Only confirm money you already have. This moves it to Completed.")
        #expect(GotItCopy.yes == "Mark received")
        #expect(GotItCopy.back == "Back")
        #expect(GotItCopy.done == "You marked it received.")
    }

    @Test func remindAskNamesAmountPayerAndBill() {
        #expect(RemindCopy.question(amount: "$300", payerFirst: "Dave", item: "Winter Junior Camp · Noah and Leo") == "Remind Dave about $300 for Winter Junior Camp · Noah and Leo?")
        #expect(RemindCopy.message == "They get one reminder for this payment.")
        #expect(RemindCopy.yes == "Send")
        #expect(RemindCopy.back == "Back")
        #expect(RemindCopy.done(payerFirst: "Dave") == "You reminded Dave.")
    }

    @Test func refundAskNamesAmountPersonWayAndBill() {
        #expect(RefundCopy.question(amount: "$35", firstName: "Dave") == "Record $35 refund to Dave?")
        #expect(RefundCopy.question(amount: "−$35", firstName: "Dave") == "Record $35 refund to Dave?")
        #expect(RefundCopy.message(whenText: "Wed, Dec 3", kind: "booking", methodLabel: "Venmo", name: "Leo’s lesson", sessionKind: nil) == "For the Dec 3 lesson payment, by Venmo. Only record money you already sent.")
        #expect(RefundCopy.message(whenText: "Wed, Dec 3", kind: "registration", methodLabel: "Cash at court", name: "Winter Junior Camp · Noah and Leo", sessionKind: nil) == "For the Dec 3 camp payment, by Cash at court. Only record money you already sent.")
        #expect(RefundCopy.message(whenText: "Dec 3", kind: "booking", methodLabel: "Zelle", name: "Cardio Tennis", sessionKind: "session") == "For the Dec 3 session payment, by Zelle. Only record money you already sent.")
        #expect(RefundCopy.yes == "Record sent")
        #expect(RefundCopy.back == "Back")
    }
}

struct PackPayTests {
    @Test func theConfirmButtonNamesTheCardTotalAndTheInAppHandoffForTheRest() {
        #expect(PackPay.confirmLabel(method: "card", totalCents: 80000) == "Pay $800")
        #expect(PackPay.confirmLabel(method: nil, totalCents: 80000) == "Pay $800")
        #expect(PackPay.confirmLabel(method: "cash", totalCents: 80000) == "Pay at the court")
        #expect(PackPay.confirmLabel(method: "venmo", totalCents: 80000) == "I’ve sent it")
        #expect(PackPay.confirmLabel(method: "zelle", totalCents: 80000) == "I’ve sent it")
    }

    @Test func cashAcknowledgesLocallyAndNeverCallsMarkSent() {
        for scope in [PackPay.MarkSentScope.booking, .registration, .order] {
            #expect(PackPay.cashAckMessage(method: "cash", scope: scope, coachFirst: "Alex", amountCents: 3500) == "Done. Pay Alex $35 at the court.")
        }
        for method in ["venmo", "zelle", "card"] {
            #expect(PackPay.cashAckMessage(method: method, scope: .booking, coachFirst: "Alex", amountCents: 3500) == nil)
            #expect(PackPay.cashAckMessage(method: method, scope: .registration, coachFirst: "Alex", amountCents: 3500) == nil)
            #expect(PackPay.cashAckMessage(method: method, scope: .order, coachFirst: "Alex", amountCents: 3500) == nil)
        }
    }

    @Test func theDoneMessagePrefersTheServerConfirmation() {
        #expect(PackPay.doneMessage(method: "venmo", coachFirst: "Alex", amountCents: 80000, serverMessage: "Paid.") == "Paid.")
        #expect(PackPay.doneMessage(method: "cash", coachFirst: "Alex", amountCents: 80000, serverMessage: nil) == "Done. Pay Alex $800 at the court.")
        #expect(PackPay.doneMessage(method: "card", coachFirst: "Alex", amountCents: 80000, serverMessage: nil) == "Paid. Alex is told.")
        #expect(PackPay.doneMessage(method: "zelle", coachFirst: "Sam", amountCents: 27500, serverMessage: "  ") == "Thanks. Sam is told you sent $275.")
        #expect(PackPay.doneMessage(method: nil, coachFirst: "Sam", amountCents: 27500, serverMessage: nil) == "Thanks. Sam is told you sent $275.")
    }

    @Test func theQuoteAndBuyPayloadsDecodeTheSharedOptionShape() throws {
        func decode<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws -> T {
            try VamoJSON.decoder().decode(type, from: JSONSerialization.data(withJSONObject: object))
        }
        let quote = try decode(PackageQuote.self, ["package": ["id": "pkg_1", "name": "10 private lessons", "credits": 10, "priceCents": 80000, "durationMinutes": 60, "kinds": ["private"], "validDays": 180],
                                                    "payOptions": [["method": "card", "priceCents": 80000, "processingFeeCents": 2400, "totalCents": 82400, "cardTiming": NSNull(), "timingText": NSNull()]],
                                                    "suggestedMethod": "card",
                                                    "payHow": ["venmoHandle": "alex-tennis", "venmoQr": NSNull(), "zelleQr": NSNull(), "zelleContact": "alex@example.com", "takesCash": true,
                                                               "methodChoices": [["value": "card", "allowed": true], ["value": "venmo", "allowed": true]]]])
        #expect(quote.package.name == "10 private lessons" && quote.suggestedMethod == "card")
        #expect(quote.package.kinds == ["private"] && quote.package.durationMinutes == 60 && quote.package.validDays == 180)
        #expect(quote.payHow?.venmoHandle == "alex-tennis" && quote.payHow?.zelleContact == "alex@example.com" && quote.payHow?.takesCash == true)
        #expect(quote.payHow?.methodChoices == [.init(value: "card", allowed: true), .init(value: "venmo", allowed: true)])
        #expect(quote.package.name == "10 private lessons" && quote.suggestedMethod == "card")
        #expect(quote.payOptions.map(\.method) == ["card"] && quote.payOptions.first?.totalCents == 82400 && quote.payOptions.first?.processingFeeCents == 2400)
        let noHint = try decode(PackageQuote.self, ["package": ["id": "pkg_1", "name": "10 private lessons", "credits": 10, "priceCents": 80000, "durationMinutes": NSNull(), "kinds": [], "validDays": NSNull()],
                                                     "payOptions": [], "suggestedMethod": NSNull()])
        #expect(noHint.suggestedMethod == nil && noHint.payOptions.isEmpty && noHint.payHow == nil)
        let bought = try decode(PackageBuyResult.self, ["purchase": NSNull(), "checkoutUrl": "https://pay.example/c/1", "message": NSNull()])
        #expect(bought.checkoutUrl?.absoluteString == "https://pay.example/c/1" && bought.purchase == nil && bought.message == nil)
        let sent = try decode(PackageBuyResult.self, ["purchase": NSNull(), "checkoutUrl": NSNull(), "message": "Paid."])
        #expect(sent.checkoutUrl == nil && sent.message == "Paid.")
    }
}

struct BalancePayQuoteTests {
    private func card(_ amount: Int = 45000, fee: Int = 1350) -> PayByCard {
        PayByCard(amountCents: amount, processingFeeCents: fee, totalCents: amount + fee)
    }

    private func how(venmo: HowToPay.Venmo? = nil, zelle: HowToPay.Zelle? = nil, cash: Bool = false, method: PayMethod? = nil) -> HowToPay {
        HowToPay(sentLabel: nil, method: method, payNow: true, amountCents: 45000, amountText: "$450", note: "", payeeName: "Alex Rivera",
                 venmo: venmo, zelle: zelle, cash: cash, sent: nil, notReceivedAt: nil, canMarkSent: true)
    }

    @Test func cardStaysAvailableOnlyWithACardQuoteAndTheFeeIsCarried() {
        let quote = BalancePayQuote.make(title: "Winter Junior Camp", subtitle: nil, amountCents: 45000, payeeName: "Alex Rivera", payByCard: card(), how: nil)!
        #expect(quote.payOptions.map(\.method) == ["card"])
        #expect(quote.payOptions.first?.processingFeeCents == 1350 && quote.payOptions.first?.totalCents == 46350)
        #expect(quote.suggestedMethod == "card" && quote.payeeFirst == "Alex" && quote.payHow == nil)
    }

    @Test func theLastUsedMethodLeadsAndUnusableChoicesStayOut() {
        let venmo = HowToPay.Venmo(handle: "alex-tennis", appUrl: URL(string: "venmo://x")!, webUrl: URL(string: "https://venmo.com/x")!, qr: nil)
        let quote = BalancePayQuote.make(title: "Winter Junior Camp", subtitle: "Noah", amountCents: 45000, payeeName: "Alex Rivera",
                                         payByCard: card(), how: how(venmo: venmo, cash: true, method: "cash"))!
        #expect(quote.payOptions.map(\.method) == ["cash", "card", "venmo"])
        #expect(quote.suggestedMethod == "cash")
        #expect(quote.payOptions.filter { $0.method != "card" }.allSatisfy { $0.processingFeeCents == 0 && $0.totalCents == 45000 })
        #expect(quote.payHow?.venmoHandle == "alex-tennis" && quote.payHow?.takesCash == true)
    }

    @Test func nothingPayableYieldsNoQuote() {
        #expect(BalancePayQuote.make(title: "Camp", subtitle: nil, amountCents: 45000, payeeName: "Alex", payByCard: nil, how: nil) == nil)
        #expect(BalancePayQuote.ordered(methods: ["card", "venmo"], suggested: "zelle") == ["card", "venmo"])
        #expect(BalancePayQuote.ordered(methods: ["card", "venmo"], suggested: "venmo") == ["venmo", "card"])
    }

    @Test func orderSheetsCarryDayLinesAndCancelTerms() {
        let quote = BalancePayQuote.make(title: "Winter Junior Camp", subtitle: nil, amountCents: 15000, payeeName: "Alex Rivera",
                                         payByCard: card(), how: nil, dayLines: ["Noah · Dec 23 · $75"], terms: "Full refund until Dec 20.")!
        #expect(quote.dayLines == ["Noah · Dec 23 · $75"])
        #expect(quote.terms == "Full refund until Dec 20.")
        let plain = BalancePayQuote.make(title: "Camp", subtitle: nil, amountCents: 45000, payeeName: "Alex", payByCard: card(), how: nil)!
        #expect(plain.dayLines == nil && plain.terms == nil)
    }
}

struct EventQuoteTests {
    @Test func theCampQuoteDecodesTheSharedOptionShape() throws {
        func decode<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws -> T {
            try VamoJSON.decoder().decode(type, from: JSONSerialization.data(withJSONObject: object))
        }
        let quote = try decode(EventQuote.self, ["event": ["id": "evt_1", "title": "Winter Junior Camp"],
                                                  "option": ["id": "opt_1", "label": "Full week", "priceCents": 22500],
                                                  "playerCount": 2,
                                                  "payOptions": [["method": "card", "priceCents": 45000, "processingFeeCents": 1350, "totalCents": 46350, "cardTiming": "at_booking"],
                                                                 ["method": "venmo", "priceCents": 45000, "processingFeeCents": 0, "totalCents": 45000, "cardTiming": NSNull()]],
                                                  "suggestedMethod": "venmo",
                                                  "payHow": ["venmoHandle": "alex-tennis", "venmoQr": NSNull(), "zelleQr": NSNull(), "zelleContact": NSNull(), "takesCash": false,
                                                             "methodChoices": [["value": "card", "allowed": true]]]])
        #expect(quote.event.title == "Winter Junior Camp" && quote.option.label == "Full week" && quote.playerCount == 2)
        #expect(quote.payOptions.map(\.method) == ["card", "venmo"] && quote.suggestedMethod == "venmo")
        #expect(quote.payOptions.first?.totalCents == 46350 && quote.payHow?.venmoHandle == "alex-tennis")
        let bare = try decode(EventQuote.self, ["event": ["id": "evt_1", "title": "Camp"], "option": ["id": "opt_1", "label": "Day", "priceCents": 9000]])
        #expect(bare.playerCount == 0 && bare.payOptions.isEmpty && bare.suggestedMethod == nil && bare.payHow == nil)
    }
}

struct SharedPaySheetModelTests {
    private func cardOptions(price: Int, fee: Int) -> [String: Any] {
        ["method": "card", "priceCents": price, "processingFeeCents": fee, "totalCents": price + fee, "cardTiming": NSNull(), "timingText": NSNull()]
    }

    private func decode<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws -> T {
        try VamoJSON.decoder().decode(type, from: JSONSerialization.data(withJSONObject: object))
    }

    private func checkInvariants(_ quote: PaySheetQuote) {
        #expect(!quote.payOptions.isEmpty && !quote.title.isEmpty && !quote.payeeFirst.isEmpty)
        #expect(quote.payOptions.map(\.method).contains(quote.suggestedMethod ?? ""))
        #expect(quote.payOptions.allSatisfy { $0.totalCents == $0.priceCents + $0.processingFeeCents })
    }

    @Test func packBalanceAndSignupBuildTheSameSheetModel() throws {
        let packQuote = try decode(PackageQuote.self, ["package": ["id": "pkg_1", "name": "10 private lessons", "credits": 10, "priceCents": 80000, "durationMinutes": NSNull(), "kinds": [], "validDays": NSNull()],
                                                        "payOptions": [cardOptions(price: 80000, fee: 2400)], "suggestedMethod": "card",
                                                        "payHow": ["venmoHandle": "alex-tennis", "venmoQr": NSNull(), "zelleQr": NSNull(), "zelleContact": NSNull(), "takesCash": true,
                                                                   "methodChoices": [["value": "card", "allowed": true]]]])
        let pack = PackPayQuote.map(packName: "10 private lessons", coachFirst: "Alex", summary: "10 credits", priceCents: 80000, quote: packQuote)
        #expect(pack.title == "10 private lessons with Alex" && pack.amountCents == 80000)
        checkInvariants(pack)
        let eventQuote = try decode(EventQuote.self, ["event": ["id": "evt_1", "title": "Winter Junior Camp"],
                                                       "option": ["id": "opt_1", "label": "Full week", "priceCents": 22500], "playerCount": 2,
                                                       "payOptions": [cardOptions(price: 45000, fee: 1350)], "suggestedMethod": "card",
                                                       "payHow": ["venmoHandle": "alex-tennis", "venmoQr": NSNull(), "zelleQr": NSNull(), "zelleContact": NSNull(), "takesCash": false,
                                                                  "methodChoices": [["value": "card", "allowed": true]]]])
        let signup = PackPayQuote.mapSignup(title: "Winter Junior Camp", subtitle: "Noah and Leo", payeeFirst: "Alex", quote: eventQuote)
        #expect(signup.amountCents == 45000)
        checkInvariants(signup)
        let card = PayByCard(amountCents: 45000, processingFeeCents: 1350, totalCents: 46350)
        let balance = BalancePayQuote.make(title: "Winter Junior Camp", subtitle: "Noah and Leo", amountCents: 45000, payeeName: "Alex Rivera", payByCard: card, how: nil)!
        #expect(balance.amountCents == signup.amountCents && balance.payOptions.map(\.method) == signup.payOptions.map(\.method))
        #expect(balance.payOptions.first?.totalCents == signup.payOptions.first?.totalCents)
        checkInvariants(balance)
    }

    @Test func heldConfirmQuotesThroughTheSignupShape() throws {
        let held = try decode(EventQuote.self, ["event": ["id": "evt_1", "title": "Winter Junior Camp"],
                                                 "option": ["id": "opt_1", "label": "Full week", "priceCents": 22500], "playerCount": 1,
                                                 "payOptions": [cardOptions(price: 22500, fee: 675)], "suggestedMethod": "card",
                                                 "payHow": ["venmoHandle": "alex-tennis", "venmoQr": NSNull(), "zelleQr": NSNull(), "zelleContact": NSNull(), "takesCash": false,
                                                            "methodChoices": [["value": "card", "allowed": true]]]])
        let confirm = PackPayQuote.mapSignup(title: "Winter Junior Camp", subtitle: "Pay to confirm", payeeFirst: "Alex", quote: held)
        #expect(confirm.amountCents == 22500)
        checkInvariants(confirm)
    }

    @Test func aPaidBillStillGetsAQuoteWithZeroOwed() {
        let quote = BalancePayQuote.make(title: "Noah’s private lesson", subtitle: nil, amountCents: 0, payeeName: "Alex Rivera", payByCard: nil, how: nil)
        #expect(quote?.amountCents == 0 && quote?.payOptions.isEmpty == true && quote?.suggestedMethod == nil)
    }

    @Test func aHeldSpotOpensThePaymentPageInsteadOfSayingNothingIsOwed() {
        let held = BalancePayQuote.make(title: "Friday Group", subtitle: nil, amountCents: 0, payeeName: "Alex Rivera", payByCard: nil, how: nil)
        #expect(BalancePayQuote.usable(held, opensCheckout: true) == nil)
        #expect(BalancePayQuote.usable(held, opensCheckout: false)?.amountCents == 0)
        #expect(BalancePayQuote.usable(nil, opensCheckout: true) == nil)
    }
}
