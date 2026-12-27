import Foundation
import Testing
@testable import VamoKit

struct WeeklyPayCopyTests {
    private let zone = "America/Los_Angeles"
    private let iso = ISO8601DateFormatter()

    private func kid(_ id: String, _ dates: [OrderQuote.QuoteDate]) -> OrderQuote.Kid {
        OrderQuote.Kid(playerId: id, name: nil, status: nil, reason: nil, lessons: 0, dates: dates)
    }

    private func date(_ day: String, _ price: Int, _ status: String = "book") -> OrderQuote.QuoteDate {
        OrderQuote.QuoteDate(sessionId: day, startsAt: iso.date(from: "2026-12-\(day)T18:00:00-08:00")!, priceCents: price, status: status, feeCents: 211, chargeAt: nil)
    }

    private func copy(kids: [OrderQuote.Kid], picked: [String], method: String) -> String {
        let choice = WeeklyPayCopy.copyChoice(kids: kids, pickedIds: picked, unitPriceCents: 6000, lateFeePct: 50, timeZone: zone, quotePlayerCount: kids.count)
        let late = WeeklyPayCopy.lateCents(priceCents: choice.unitCents, lateFeePct: 50)
        if method == "card" {
            return WeeklyPayCopy.cardCopy(windowHours: 24, lateCents: late, unitCents: choice.unitCents, hasCardFee: true, players: choice.players, firstTooLate: false, perDateFees: choice.perDateFees)
        }
        if method == "cash" {
            return SeriesAcceptCopy.cancelTermsLine(windowHours: 24, lateCents: late, unitCents: choice.unitCents, firstWithinWindow: false, players: choice.players, perDateFees: choice.perDateFees)
        }
        return WeeklyPayCopy.venmoCopy(windowHours: 24, lateCents: late, unitCents: choice.unitCents, coach: "Alex", players: choice.players, firstTooLate: false, perDateFees: choice.perDateFees)
    }

    @Test func twoChildrenShareOnePricePerChild() {
        let kids = [kid("k1", [date("30", 6000), date("31", 6000)]), kid("k2", [date("30", 6000), date("31", 6000)])]
        #expect(copy(kids: kids, picked: ["k1", "k2"], method: "card").contains("$30, half the price, for each player."))
        #expect(copy(kids: kids, picked: ["k1", "k2"], method: "venmo").contains("$30, half the price, for each player."))
        #expect(copy(kids: kids, picked: ["k1", "k2"], method: "cash").contains("$30, half the price, for each player."))
        #expect(copy(kids: kids, picked: ["k1"], method: "card").contains("$30, half the price."))
    }

    @Test func partialCoverAndSingleOddDateListSums() {
        let kids = [kid("k1", [date("30", 6000), date("31", 6000)]), kid("k2", [date("31", 6000)])]
        #expect(copy(kids: kids, picked: ["k1", "k2"], method: "card").contains("the late fee is half its price: $30 for Dec 30 and $60 for Dec 31."))
        let odd = [kid("k1", [date("30", 6000), date("31", 9000)])]
        #expect(copy(kids: odd, picked: ["k1"], method: "card").contains("the late fee is half its price: $30 for Dec 30 and $45 for Dec 31."))
    }

    @Test func cardCopyMatchesTheMock() {
        #expect(WeeklyPayCopy.cardCopy(windowHours: 24, lateCents: 2000, unitCents: 4000, hasCardFee: true, players: 1, firstTooLate: false)
            == "Each lesson is free to cancel until 24 hours before. That is when your card is charged for it. If you cancel a lesson later, the late fee is $20, half the price. Its card fee isn’t given back.")
        #expect(WeeklyPayCopy.cardCopy(windowHours: 24, lateCents: 2000, unitCents: 4000, hasCardFee: true, players: 1, firstTooLate: true)
            == "The first lesson is less than 24 hours away, so it can’t be cancelled for free and is charged now. The others are free to cancel until 24 hours before. That is when your card is charged for them. If you cancel a lesson later, the late fee is $20, half the price. Its card fee isn’t given back.")
        #expect(WeeklyPayCopy.cardCopy(windowHours: 24, lateCents: 2000, unitCents: 4000, hasCardFee: true, players: 2, firstTooLate: false).hasSuffix("half the price, for each player. Its card fee isn’t given back."))
        #expect(WeeklyPayCopy.cardCopy(windowHours: 24, lateCents: 0, unitCents: 4000, hasCardFee: true, players: 1, firstTooLate: false)
            == "Every lesson is free to cancel until it starts. Your card is charged once per lesson, as listed above.")
        #expect(WeeklyPayCopy.cardCopy(windowHours: 24, lateCents: 4000, unitCents: 4000, hasCardFee: false, players: 1, firstTooLate: false).hasSuffix("the late fee is $40, the full price."))
    }

    @Test func venmoCopyPaysBack() {
        #expect(WeeklyPayCopy.venmoCopy(windowHours: 24, lateCents: 2000, unitCents: 4000, coach: "Alex", players: 1, firstTooLate: false)
            == "Each lesson is free to cancel until 24 hours before. Cancel by then and Alex pays you back. If you cancel a lesson later, the late fee is $20, half the price.")
        #expect(WeeklyPayCopy.venmoCopy(windowHours: 24, lateCents: 0, unitCents: 4000, coach: "Alex", players: 1, firstTooLate: false)
            == "Every lesson is free to cancel until it starts. Cancel by then and Alex pays you back.")
    }

    @Test func lateFeeRoundsLikeTheWeb() {
        #expect(WeeklyPayCopy.lateCents(priceCents: 4000, lateFeePct: 50) == 2000)
        #expect(WeeklyPayCopy.lateCents(priceCents: 999, lateFeePct: 50) == 500)
    }

    @Test func hoursTextKeepsTheSingularAndCountsWholeDays() {
        #expect(WeeklyPayCopy.hoursText(1) == "1 hour")
        #expect(WeeklyPayCopy.hoursText(24) == "24 hours")
        #expect(WeeklyPayCopy.hoursText(48) == "2 days")
    }
}
