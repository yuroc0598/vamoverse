import Foundation
import Testing
@testable import VamoKit

struct CampWholeCancelTests {
    private let zone = "America/Los_Angeles"
    private let now = Date(timeIntervalSince1970: 1798324800)

    private func day(_ id: String, _ date: String, starts: String, ends: String, status: String = "scheduled") throws -> EventDayView {
        try VamoJSON.decoder().decode(EventDayView.self, from: Data("""
            {"id":"\(id)","date":"\(date)","startsAt":"\(starts)","endsAt":"\(ends)","status":"\(status)",
             "cancelReason":null,"seatsTaken":0,"canCancel":true,"plan":null,"planSkills":null,"planNote":null}
            """.utf8))
    }

    private func money(free: String?, until: String?, paid: Int, late: Int, cardKept: Int, feePct: Int?, started: Bool, back: String) throws -> CancelMoney {
        let freeJson = free.map { "\"" + $0 + "\"" } ?? "null"
        let untilJson = until.map { "\"" + $0 + "\"" } ?? "null"
        let feeJson = feePct.map { String(describing: $0) } ?? "null"
        let startedJson = started ? "true" : "false"
        return try VamoJSON.decoder().decode(CancelMoney.self, from: Data("""
            {"freeUntil":\(untilJson),"freeBecause":\(freeJson),
             "paidCents":\(paid),"lateFeeCents":\(late),"cardFeeKeptCents":\(cardKept),"prepaidUsed":false,
             "windowHours":null,"feePercent":\(feeJson),"started":\(startedJson),
             "remainingBillCents":null,"back":\(back)}
            """.utf8))
    }

    private func cardBack(price: Int, fee: Int) -> String {
        "{\"totalCents\":\(price + fee),\"lines\":[{\"way\":\"card\",\"method\":null,\"priceCents\":\(price),\"cardFeeCents\":\(fee),\"lessons\":0}]}"
    }

    private func sendsBack(method: String, price: Int) -> String {
        "{\"totalCents\":\(price),\"lines\":[{\"way\":\"coach_sends\",\"method\":\"\(method)\",\"priceCents\":\(price),\"cardFeeCents\":0,\"lessons\":0}]}"
    }

    private func arrivedBack(price: Int) -> String {
        "{\"totalCents\":\(price),\"lines\":[{\"way\":\"if_arrived\",\"method\":\"venmo\",\"priceCents\":\(price),\"cardFeeCents\":0,\"lessons\":0}]}"
    }

    private func offBillBack(price: Int) -> String {
        "{\"totalCents\":\(price),\"lines\":[{\"way\":\"off_bill\",\"method\":null,\"priceCents\":\(price),\"cardFeeCents\":0,\"lessons\":0}]}"
    }

    private let emptyBack = "{\"totalCents\":0,\"lines\":[]}"
    private let past = "2026-12-21T17:00:00.000Z"
    private let future = "2027-01-05T17:00:00.000Z"

    @Test func scopeCountsOnlyDaysAlexDidntCancel() throws {
        let days = [
            try day("d1", "2026-12-28", starts: "2026-12-28T17:00:00Z", ends: "2026-12-29T01:00:00Z"),
            try day("d2", "2026-12-29", starts: "2026-12-29T17:00:00Z", ends: "2026-12-30T01:00:00Z"),
            try day("d3", "2026-12-30", starts: "2026-12-30T17:00:00Z", ends: "2026-12-31T01:00:00Z"),
            try day("d0", "2026-12-21", starts: "2026-12-21T17:00:00Z", ends: "2026-12-22T01:00:00Z", status: "cancelled"),
        ]
        #expect(CampWholeCancel.countable(days).count == 3)
        #expect(CampWholeCancel.remaining(days, now: now).count == 3)
        #expect(CampWholeCancel.scopeLine(total: 3, left: 3) == "All 3 days")
        #expect(CampWholeCancel.scopeLine(total: 2, left: 2) == "Both days")
        #expect(CampWholeCancel.scopeLine(total: 3, left: 2) == "The 2 days that are left")
        #expect(CampWholeCancel.scopeLine(total: 3, left: 1) == "The 1 day that is left")
    }

    @Test func whatLineRangesConsecutiveDaysAndListsTheRest() throws {
        let camp = [
            try day("d1", "2026-12-28", starts: "2026-12-28T17:00:00Z", ends: "2026-12-29T01:00:00Z"),
            try day("d2", "2026-12-29", starts: "2026-12-29T17:00:00Z", ends: "2026-12-30T01:00:00Z"),
            try day("d3", "2026-12-30", starts: "2026-12-30T17:00:00Z", ends: "2026-12-31T01:00:00Z"),
        ]
        #expect(CampWholeCancel.whatLine(eventTitle: "Junior Camp", days: camp, timeZone: zone, tournament: false) == "Junior Camp · Dec 28–30")
        let split = [
            try day("d1", "2026-12-21", starts: "2026-12-21T17:00:00Z", ends: "2026-12-22T01:00:00Z"),
            try day("d2", "2026-12-23", starts: "2026-12-23T17:00:00Z", ends: "2026-12-24T01:00:00Z"),
        ]
        #expect(CampWholeCancel.whatLine(eventTitle: "Winter Junior Camp", days: split, timeZone: zone, tournament: false) == "Winter Junior Camp · Dec 21 and Dec 23")
        let tourney = [try day("t1", "2026-12-12", starts: "2026-12-12T16:30:00Z", ends: "2026-12-12T20:30:00Z")]
        #expect(CampWholeCancel.whatLine(eventTitle: "Holiday Junior Open", days: tourney, timeZone: zone, tournament: true) == "Holiday Junior Open · Sat, Dec 12 · 8:30 AM")
    }

    @Test func titleAndToastNameOneOfTwo() throws {
        #expect(CampWholeCancel.title(playerCount: 1, firstName: nil) == "Cancel this sign-up?")
        #expect(CampWholeCancel.title(playerCount: 2, firstName: "Noah") == "Cancel Noah’s sign-up?")
        #expect(CampWholeCancel.doneToast(name: nil, others: [], coachFirst: "Alex") == "Cancelled. Alex is told.")
        #expect(CampWholeCancel.doneToast(name: "Noah", others: ["Leo"], coachFirst: "Alex") == "Noah’s sign-up cancelled. Leo is still signed up. Alex is told.")
    }

    @Test func freeQuestionKeepsTheDayWordsWithASignUpButton() throws {
        let card = try money(free: "rule", until: future, paid: 25500, late: 0, cardKept: 0, feePct: nil, started: false, back: cardBack(price: 25500, fee: 793))
        let q = CampWholeCancel.question(money: card, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(q.sentence == "$262.93 goes back to your card ($255 + $7.93 card fee).")
        #expect(q.button == "Cancel sign-up")
        let venmo = try money(free: "rule", until: future, paid: 25500, late: 0, cardKept: 0, feePct: nil, started: false, back: sendsBack(method: "venmo", price: 25500))
        #expect(CampWholeCancel.question(money: venmo, coachFirst: "Alex", timeZone: zone, now: now).sentence == "Alex sends $255 back by Venmo.")
        let reported = try money(free: "rule", until: future, paid: 0, late: 0, cardKept: 0, feePct: nil, started: false, back: arrivedBack(price: 25500))
        #expect(CampWholeCancel.question(money: reported, coachFirst: "Alex", timeZone: zone, now: now).sentence == "If Alex already has the $255, it comes back.")
        let unpaid = try money(free: "rule", until: future, paid: 0, late: 0, cardKept: 0, feePct: nil, started: false, back: emptyBack)
        let uq = CampWholeCancel.question(money: unpaid, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(uq.sentence == "You haven’t paid, so there’s nothing to refund.")
        #expect(uq.button == "Cancel sign-up")
    }

    @Test func paidByCardAddsUpAndNamesTheDays() throws {
        let json = "{\"freeUntil\":\"\(past)\",\"freeBecause\":null,\"paidCents\":7500,\"chargedCents\":7734,\"owedCents\":7500,\"lateFeeCents\":3750,\"cardFeeKeptCents\":234,\"prepaidUsed\":false,\"feePercent\":50,\"started\":false,\"back\":\(cardBack(price: 3750, fee: 0))}"
        let money = try VamoJSON.decoder().decode(CancelMoney.self, from: Data(json.utf8))
        let q = CampWholeCancel.question(money: money, coachFirst: "Alex", timeZone: zone, now: now, forLabel: "Wed, Dec 30")
        #expect(q.lines.map(\.label) == ["Paid for Wed, Dec 30", "Late fee", "Card fee", "Back to your card"])
        #expect(q.lines.map(\.value) == ["$77.34", "$37.50", "$2.34 · not given back", "$37.50"])
    }

    @Test func theDaysAreThoseOfTheChildWhoLeaves() throws {
        let first = "{\"id\":\"d1\",\"date\":\"2026-12-28\",\"startsAt\":\"2026-12-28T17:00:00Z\",\"endsAt\":\"2026-12-29T01:00:00Z\",\"status\":\"scheduled\",\"seatsTaken\":0,\"canCancel\":true}"
        let second = first.replacingOccurrences(of: "d1", with: "d3").replacingOccurrences(of: "2026-12-29T01", with: "2026-12-31T01").replacingOccurrences(of: "2026-12-28", with: "2026-12-30")
        func child(_ name: String, _ days: String) -> String {
            "{\"playerId\":\"p-\(name)\",\"name\":\"\(name) Kim\",\"feeLines\":[],\"days\":[\(days)],\"money\":{\"paidCents\":0,\"lateFeeCents\":0,\"cardFeeKeptCents\":0,\"prepaidUsed\":false,\"started\":false,\"back\":\(emptyBack)}}"
        }
        let json = "{\"version\":\"v\",\"together\":null,\"players\":[\(child("Leo", second)),\(child("Noah", first + "," + second))]}"
        let quote = try VamoJSON.decoder().decode(CancelQuote.self, from: Data(json.utf8))
        let (leo, noah) = (quote.players[0], quote.players[1])
        #expect(CampWholeCancel.days(of: [noah], onPage: []).map(\.id) == ["d1", "d3"])
        #expect(CampWholeCancel.days(of: [leo], onPage: noah.days ?? []).map(\.id) == ["d3"])
        #expect(CampWholeCancel.days(of: [leo, noah], onPage: []).map(\.id) == ["d1", "d3"])
        #expect(CampWholeCancel.childDays(players: [leo, noah], timeZone: zone, now: now) == ["Leo: Dec 30", "Noah: Dec 28 and Dec 30"])
        #expect(CampWholeCancel.childDays(players: [noah], timeZone: zone, now: now) == nil)
        #expect(CampWholeCancel.childDays(players: [noah, noah], timeZone: zone, now: now) == nil)
    }

    @Test func lateQuestionKeepsHalfWithTheLessonLines() throws {
        let card = try money(free: nil, until: past, paid: 25500, late: 12750, cardKept: 793, feePct: 50, started: false, back: cardBack(price: 12750, fee: 0))
        let q = CampWholeCancel.question(money: card, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(q.rule == "Free cancelling ended Mon, Dec 21 at 9 AM. Alex keeps half of the price.")
        #expect(q.lines.map(\.label) == ["Paid", "Late fee", "Card fee", "Back to your card"])
        #expect(q.lines.map(\.value) == ["$255", "$127.50", "$7.93 · not given back", "$127.50"])
        #expect(q.button == "Cancel and get $127.50 back")
        let venmo = try money(free: nil, until: past, paid: 25500, late: 12750, cardKept: 0, feePct: 50, started: false, back: sendsBack(method: "venmo", price: 12750))
        let vq = CampWholeCancel.question(money: venmo, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(vq.lines.map(\.label) == ["Paid", "Late fee", "Alex sends back"])
        #expect(vq.button == "Cancel and get $127.50 back")
        let reported = try money(free: nil, until: past, paid: 25500, late: 12750, cardKept: 0, feePct: 50, started: false, back: arrivedBack(price: 12750))
        let rq = CampWholeCancel.question(money: reported, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(rq.lines.map(\.label) == ["Reported by Venmo", "Late fee", "Alex sends back, if it arrived"])
        #expect(rq.button == "Cancel with a $127.50 late fee")
    }

    @Test func lateUnpaidOwesNothingWhileTheServerCallsItFree() throws {
        let unpaid = try money(free: "rule", until: future, paid: 0, late: 0, cardKept: 0, feePct: 50, started: false, back: emptyBack)
        let q = CampWholeCancel.question(money: unpaid, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(q.rule == "Free to cancel until Tue, Jan 5 at 9 AM.")
        #expect(q.sentence == "You haven’t paid, so there’s nothing to refund.")
        #expect(q.lines.isEmpty)
        #expect(q.button == "Cancel sign-up")
        let billed = try money(free: "rule", until: future, paid: 0, late: 0, cardKept: 0, feePct: 50, started: false, back: offBillBack(price: 30000))
        let bq = CampWholeCancel.question(money: billed, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(bq.sentence == "$300 comes off your bill. Nothing is left to pay.")
        #expect(bq.button == "Cancel sign-up")
    }

    @Test func startedQuestionComesBackEmptyOrUnpaid() throws {
        let paid = try money(free: nil, until: past, paid: 25500, late: 25500, cardKept: 0, feePct: 100, started: true, back: cardBack(price: 0, fee: 0))
        let q = CampWholeCancel.question(money: paid, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(q.rule == "The camp has started, so nothing comes back.")
        #expect(q.lines.map(\.label) == ["Paid", "Back to your card"])
        #expect(q.button == "Cancel with no refund")
        let unpaid = try money(free: nil, until: past, paid: 0, late: 0, cardKept: 0, feePct: nil, started: true, back: emptyBack)
        let uq = CampWholeCancel.question(money: unpaid, coachFirst: "Alex", timeZone: zone, now: now)
        #expect(uq.rule == "The camp has started.")
        #expect(uq.sentence == "You haven’t paid, so there’s nothing to pay.")
        #expect(uq.button == "Cancel sign-up")
    }

    @Test func startedTournamentFallsThroughToLate() throws {
        let paid = try money(free: nil, until: past, paid: 3000, late: 1500, cardKept: 105, feePct: 50, started: true, back: cardBack(price: 1500, fee: 0))
        let q = CampWholeCancel.question(money: paid, coachFirst: "Alex", timeZone: zone, now: now, tournament: true, paidFor: "Sat, Dec 12")
        #expect(!q.rule.contains("camp"))
        #expect(q.lines.map(\.label) == ["Paid for Sat, Dec 12", "Late fee", "Card fee", "Back to your card"])
        #expect(q.lines.map(\.value) == ["$30", "$15", "$1.05 · not given back", "$15"])
        #expect(q.button == "Cancel and get $15 back")
        #expect(CampWholeCancel.startedRule(coachFirst: "Alex") == "It has started, so it can’t be cancelled here. Message Alex instead.")
    }

    @Test func lateTournamentUnpaidKeepsTheDayStillPayForm() throws {
        let unpaid = try money(free: nil, until: past, paid: 0, late: 1500, cardKept: 0, feePct: 50, started: false, back: offBillBack(price: 1500))
        let uq = CampWholeCancel.question(money: unpaid, coachFirst: "Alex", timeZone: zone, now: now, tournament: true, paidFor: "Sat, Dec 12")
        #expect(uq.rule == "Free cancelling ended Mon, Dec 21 at 9 AM. Alex keeps half of the price.")
        #expect(uq.lines.map(\.label) == ["Paid for Sat, Dec 12", "Late fee", "Comes off your bill"])
        #expect(uq.button == "Cancel with a $15 late fee")
    }

    @Test func tournamentTitleWhatAndToastUseSpots() throws {
        #expect(CampWholeCancel.titleTournament(firstName: "Noah", isSelf: false, eventTitle: "Holiday Junior Open") == "Cancel Noah’s spot in Holiday Junior Open?")
        #expect(CampWholeCancel.titleTournament(firstName: "Maya", isSelf: true, eventTitle: "Holiday Junior Open") == "Cancel your spot in Holiday Junior Open?")
        let one = [try day("t1", "2026-12-12", starts: "2026-12-12T16:30:00Z", ends: "2026-12-12T20:30:00Z")]
        #expect(CampWholeCancel.whatLine(eventTitle: "Holiday Junior Open", days: one, timeZone: zone, tournament: true) == "Holiday Junior Open · Sat, Dec 12 · 8:30 AM")
        let two = [
            try day("t1", "2026-12-12", starts: "2026-12-12T16:30:00Z", ends: "2026-12-12T20:30:00Z"),
            try day("t2", "2026-12-13", starts: "2026-12-13T16:30:00Z", ends: "2026-12-13T20:30:00Z"),
        ]
        #expect(CampWholeCancel.whatLine(eventTitle: "Holiday Junior Open", days: two, timeZone: zone, tournament: true) == "Holiday Junior Open · Dec 12 and Dec 13")
        let free = try money(free: "rule", until: future, paid: 3000, late: 0, cardKept: 0, feePct: nil, started: false, back: cardBack(price: 3000, fee: 105))
        let fq = CampWholeCancel.question(money: free, coachFirst: "Alex", timeZone: zone, now: now, tournament: true)
        #expect(fq.sentence == "$31.05 goes back to your card ($30 + $1.05 card fee).")
        #expect(fq.button == "Cancel spot")
        #expect(CampWholeCancel.doneToast(name: "Noah", others: ["Leo"], coachFirst: "Alex", tournament: true) == "Noah’s spot cancelled. Leo is still booked. Alex is told.")
    }

    @Test func doneToastRepeatsTheRemainingBill() {
        #expect(CampWholeCancel.doneToast(name: nil, others: [], coachFirst: "Alex", leftToPayCents: 22500) == "Cancelled. $225 is left to pay. Alex is told.")
        #expect(CampWholeCancel.doneToast(name: nil, others: [], coachFirst: "Alex", leftToPayCents: 0) == "Cancelled. Alex is told.")
    }

    @Test func fullPriceCashBillSaysEachChildStillOwesIt() throws {
        func player(_ name: String, _ id: String, freeUntil: String) throws -> CancelQuotePlayer {
            try VamoJSON.decoder().decode(CancelQuotePlayer.self, from: Data("""
            {"playerId":"\(id)","name":"\(name)","bookingId":null,"registrationId":null,
             "money":{"freeUntil":"\(freeUntil)","freeBecause":null,"paidCents":0,"lateFeeCents":0,"cardFeeKeptCents":0,"prepaidUsed":false,"windowHours":null,"feePercent":100,"started":false,"remainingBillCents":null,"back":{"totalCents":0,"lines":[]}},
             "feeLines":null,"days":null}
            """.utf8))
        }
        func part(_ child: String, _ cents: Int) throws -> RegistrationBillPart {
            try VamoJSON.decoder().decode(RegistrationBillPart.self, from: Data("""
            {"child":"\(child)","day":"Dec 21","dayId":"d1","amountCents":\(cents),"lateFeeCents":0}
            """.utf8))
        }
        let players = [try player("Noah Kim", "noah", freeUntil: "2027-01-05T17:00:00.000Z"), try player("Leo Kim", "leo", freeUntil: "2027-01-07T17:00:00.000Z")]
        let parts = [try part("Noah Kim", 7500), try part("Leo Kim", 7500)]
        let lines = try #require(CampSignupTerms.billKidLines(players: players, parts: parts, refundFullDaysBefore: 7, paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "cash", now: now))
        #expect(lines.count == 2)
        #expect(lines.allSatisfy { $0.contains("you still owe $75, the full price.") })
        #expect(!lines.joined().contains("nothing comes back"))
    }
}
