import Foundation
import Testing
@testable import VamoKit

struct PackPayTests {
    @Test func theConfirmButtonNamesTheCardTotalAndTheInAppHandoffForTheRest() {
        #expect(PackPay.confirmLabel(method: "card", totalCents: 80000) == "Pay $800")
        #expect(PackPay.confirmLabel(method: nil, totalCents: 80000) == "Pay $800")
        #expect(PackPay.confirmLabel(method: "cash", totalCents: 80000) == "Pay at the court")
        #expect(PackPay.confirmLabel(method: "venmo", totalCents: 80000) == "I’ve sent it")
        #expect(PackPay.confirmLabel(method: "zelle", totalCents: 80000) == "I’ve sent it")
    }

    @Test func theDoneMessagePrefersTheServerConfirmation() {
        #expect(PackPay.doneMessage(method: "venmo", coachFirst: "Alex", amountCents: 80000, serverMessage: "Paid.") == "Paid.")
        #expect(PackPay.doneMessage(method: "cash", coachFirst: "Alex", amountCents: 80000, serverMessage: nil) == "Done. Pay Alex $800 at the court.")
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
