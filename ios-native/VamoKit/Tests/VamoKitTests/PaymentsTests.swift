import Foundation
import Testing
@testable import VamoKit

struct PaymentsTests {
    @Test func payHowUpdateSendsBothKeysAndNullClears() throws {
        let body = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(PayHowUpdateInput(venmoHandle: "alex-coach", zelleContact: nil))) as? [String: Any] ?? [:]
        #expect(body.keys.sorted() == ["venmoHandle", "zelleContact"])
        #expect(body["venmoHandle"] as? String == "alex-coach")
        #expect(body["zelleContact"] is NSNull)
    }

    @Test func howToPayDecodesAndShowsNotReceivedOnlyWithoutANewClaim() throws {
        let json = #"""
        {"method":null,"payNow":true,"amountCents":6000,"amountText":"60.00","note":"Private lesson Dec 2 – Ravi","payeeName":"Alex",
         "venmo":{"handle":"alex-coach","appUrl":"venmo://paycharge?txn=pay&recipients=alex-coach&amount=60.00&note=x","webUrl":"https://venmo.com/alex-coach?txn=pay&amount=60.00&note=x","qr":null},
         "zelle":{"qr":"https://enroll.zellepay.com/qr-codes?data=abc","contact":null},
         "cash":true,"sent":null,"notReceivedAt":"2026-12-03T18:00:00.000Z","canMarkSent":true}
        """#
        let how = try VamoJSON.decoder().decode(HowToPay.self, from: Data(json.utf8))
        #expect(how.method == nil && how.venmo?.appUrl.scheme == "venmo" && how.zelle?.contact == nil && how.cash)
        #expect(how.showNotReceived)

        let sentAgain = json.replacingOccurrences(of: #""sent":null"#, with: #""sent":{"method":"venmo","at":"2026-12-03T19:00:00.000Z","amountCents":6000,"backCents":0}"#)
        #expect(try !VamoJSON.decoder().decode(HowToPay.self, from: Data(sentAgain.utf8)).showNotReceived)
    }

    @Test func payOptionAndChoicesDecode() throws {
        let option = try VamoJSON.decoder().decode(PayOption.self, from: Data(#"{"method":"card","priceCents":10000,"processingFeeCents":330,"totalCents":10330,"cardTiming":"at_booking"}"#.utf8))
        #expect(option.totalCents == option.priceCents + option.processingFeeCents)
        let choice = try VamoJSON.decoder().decode(MethodChoice.self, from: Data(#"{"value":"venmo","allowed":false,"reason":"venmo_not_set_up","message":"Add your Venmo username first."}"#.utf8))
        #expect(!choice.allowed && choice.id == "venmo")
    }

    @Test func remindedDecodesWhenTheServerSendsNoNextDate() throws {
        let reminded = try VamoJSON.decoder().decode(Reminded.self, from: Data(#"{"remindedAt":"2026-12-24T08:00:00.000Z","nextAllowedAt":null}"#.utf8))
        #expect(reminded.nextAllowedAt == nil)
    }
}
