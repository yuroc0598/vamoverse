import Foundation
import Testing
@testable import VamoKit

struct CampBillBoxTests {
    private let zone = "America/Los_Angeles"
    private let iso = ISO8601DateFormatter()

    private func terms(priceCents: Int = 30000, noun: String = "camp", lateRefundPct: Int = 50, fullRefundDaysBefore: Int = 0) -> CampSignupTermsData {
        CampSignupTermsData(fullRefundDaysBefore: fullRefundDaysBefore, lateRefundPct: lateRefundPct, timeZone: zone, coachFirst: "Alex",
                            children: [CampSignupTermsChild(name: "Noah and Leo", priceCents: priceCents,
                                                            firstStart: iso.date(from: "2026-12-21T09:00:00-08:00")!)], noun: noun)
    }

    @Test func billBoxUsesTheServerFreeUntil() {
        let free = iso.date(from: "2026-12-14T09:00:00-08:00")!
        let now = iso.date(from: "2026-12-10T10:00:00-08:00")!
        #expect(CampSignupTerms.billBox(terms: terms(), method: "venmo", freeUntil: free, now: now)
            == ["Free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $150. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back."])
        #expect(CampSignupTerms.billBox(terms: terms(), method: "zelle", freeUntil: free, now: now)
            == ["Free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $150. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back."])
        #expect(CampSignupTerms.billBox(terms: terms(), method: "card", freeUntil: free, now: now)
            == ["Your card is charged now. Free to cancel until Mon, Dec 14 at 9 AM. After that, half the price comes back: $150, without the card fee. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back."])
        #expect(CampSignupTerms.billBox(terms: terms(), method: "cash", freeUntil: free, now: now)
            == ["Free to cancel until Mon, Dec 14 at 9 AM. After that, you still owe $150. From Mon, Dec 21 at 9 AM, when the camp starts, you owe all of it."])
    }

    @Test func aTournamentIsCalledATournament() {
        let free = iso.date(from: "2026-12-14T09:00:00-08:00")!
        for now in ["2026-12-10T10:00:00-08:00", "2026-12-16T10:00:00-08:00"].compactMap({ iso.date(from: $0) }) {
            for method in ["card", "venmo", "zelle", "cash"] {
                let text = CampSignupTerms.billBox(terms: terms(noun: "tournament"), method: method, freeUntil: free, now: now)?.joined() ?? ""
                #expect(text.contains("when the tournament starts"))
                #expect(!text.contains("camp"))
            }
        }
    }

    @Test func billBoxAfterFreeUntilAndFallbacks() {
        let free = iso.date(from: "2026-12-14T09:00:00-08:00")!
        let late = iso.date(from: "2026-12-16T10:00:00-08:00")!
        #expect(CampSignupTerms.billBox(terms: terms(), method: "venmo", freeUntil: free, now: late)
            == ["Free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, Alex sends half the price back: $150. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back."])
        #expect(CampSignupTerms.billBox(terms: terms(), method: "venmo", freeUntil: nil, now: late) == nil)
        #expect(CampSignupTerms.billBox(terms: terms(), method: "venmo", freeUntil: free, now: iso.date(from: "2026-12-22T10:00:00-08:00")!) == nil)
    }

    @Test func cardNamesTheChargeOnceAtEveryPercentageBeforeAndAfter() {
        let free = iso.date(from: "2026-12-14T09:00:00-08:00")!
        let befores = iso.date(from: "2026-12-10T10:00:00-08:00")!
        let after = iso.date(from: "2026-12-16T10:00:00-08:00")!
        for refund in [100, 75, 50, 0] {
            for method in ["card", "venmo", "zelle", "cash"] {
                for now in [befores, after] {
                    let want = method == "card" ? 1 : 0
                    let bill = CampSignupTerms.billBox(terms: terms(lateRefundPct: refund), method: method, freeUntil: free, now: now)?.joined() ?? ""
                    #expect(bill.components(separatedBy: "Your card is charged now.").count - 1 == want, "bill \(refund) \(method)")
                    let single = CampSignupTerms.box(terms: terms(lateRefundPct: refund, fullRefundDaysBefore: 7), method: method, now: now)?.joined() ?? ""
                    #expect(single.components(separatedBy: "Your card is charged now.").count - 1 == want, "box \(refund) \(method)")
                }
            }
        }
    }
}
