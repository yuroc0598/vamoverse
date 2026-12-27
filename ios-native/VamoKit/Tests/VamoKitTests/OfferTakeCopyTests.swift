import Foundation
import Testing
@testable import VamoKit

struct OfferTakeCopyTests {
    @Test func takeWordsMatchTheWeb() {
        #expect(PayWayCopy.cashAtCourt == "Cash at court")
        #expect(PayWayCopy.label("cash") == "Cash at court")
        #expect(OfferTakeCopy.payTotal(totalCents: 9300) == "Pay $93")
        #expect(OfferTakeCopy.payAtCourt == "Pay at the court")
        #expect(OfferTakeCopy.sentIt == "I’ve sent it")
        #expect(OfferTakeCopy.expired == "This offer expired. Nothing was booked or charged.")
        #expect(OfferTakeCopy.raceNothing == "Nothing was given up.")
        let iso = ISO8601DateFormatter()
        let expires = iso.date(from: "2026-12-12T19:00:00-08:00")!
        #expect(OfferTakeCopy.takeBy(date: expires, timeZone: "America/Los_Angeles") == "Take it by Sat, Dec 12 at 7 PM")
    }

    @Test func aCardThatIsChargedLaterBooksAndDoesNotPay() {
        #expect(OfferTakeCopy.card(totalCents: 4151, cardTiming: "at_booking", cancelState: "free_until") == "Pay $41.51")
        #expect(OfferTakeCopy.card(totalCents: 4151, cardTiming: "day_before", cancelState: "free_until") == "Book · $41.51")
        #expect(OfferTakeCopy.card(totalCents: 4151, cardTiming: "day_before", cancelState: "no_fee") == "Book · $41.51")
        #expect(OfferTakeCopy.card(totalCents: 4151, cardTiming: "day_before", cancelState: "too_late") == "Pay $41.51")
        #expect(OfferTakeCopy.card(totalCents: 4151, cardTiming: "after_session", cancelState: "too_late") == "Book · $41.51")
        #expect(OfferTakeCopy.card(totalCents: 4151, cardTiming: nil, cancelState: nil) == "Pay $41.51")
    }
}
