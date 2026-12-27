import Foundation
import Testing
@testable import VamoKit

struct ClassPayBlocksTests {
    private static let howJSON = """
    {"method":"venmo","payNow":true,"amountCents":4000,"amountText":"$40","note":"3.5 Doubles Clinic Dec 9 - Noah","payeeName":"Alex Rivera",
    "venmo":{"handle":"alex-tennis","appUrl":"venmo://paycharge?txn=pay&recipients=alex-tennis","webUrl":"https://venmo.com/alex-tennis","qr":"qr-bytes"},
    "zelle":{"qr":null,"contact":"alex@tennis.club"},"cash":false,"sent":null,"notReceivedAt":null,"canMarkSent":true,"sentLabel":null}
    """

    @Test func howToPayDecodes() throws {
        let how = try JSONDecoder().decode(HowToPay.self, from: Data(Self.howJSON.utf8))
        #expect(how.amountText == "$40")
        #expect(how.venmo?.handle == "alex-tennis")
        #expect(how.zelle?.contact == "alex@tennis.club")
        #expect(how.sent == nil)
    }

    @Test func quoteCarriesHowToPay() throws {
        let json = """
        {"playersText":"Noah","lines":[],"feeText":null,"totalText":"$40","totalCents":4000,"players":null,"ask":null,"notes":null,"repeatText":null,"howToPay":\(Self.howJSON)}
        """
        let quote = try JSONDecoder().decode(OrderQuote.self, from: Data(json.utf8))
        #expect(quote.howToPay?.amountCents == 4000)
    }

    @Test func explainersMatchWeb() {
        #expect(ClassPayCopy.venmoExplainer(amountText: "$40", coachFirst: "Alex") == "Opens Venmo with $40 to Alex filled in. Come back and tap I’ve sent it.")
        #expect(ClassPayCopy.zelleExplainer(amountText: "$40", contact: "alex@tennis.club") == "Send $40 by Zelle in your bank app to alex@tennis.club. Then tap I’ve sent it.")
        #expect(ClassPayCopy.coachFirst("Alex Rivera") == "Alex")
    }
}
