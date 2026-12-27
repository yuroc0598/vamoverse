import Foundation
import Testing
@testable import VamoKit

struct OncePayNoteTests {
    private let zone = "America/Los_Angeles"
    private let iso = ISO8601DateFormatter()
    private let start = ISO8601DateFormatter().date(from: "2026-12-02T18:00:00-08:00")!
    private let now = ISO8601DateFormatter().date(from: "2026-11-30T10:00:00-08:00")!

    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private func note(method: PayMethod = "card", windowHours: Int = 24, baseCents: Int = 4000, lateFeePct: Int = 50,
                      cardFeeCents: Int = 151, totalCents: Int = 4151, timing: String = "day_before",
                      now: Date? = nil) -> String? {
        OncePayNote.note(windowHours: windowHours, startsAt: start, baseCents: baseCents, lateFeePct: lateFeePct,
                         cardFeeCents: cardFeeCents, totalCents: totalCents, timing: timing, method: method,
                         coach: "Alex", timeZone: zone, now: now ?? self.now)
    }

    @Test func freeCells() {
        #expect(note(method: "card") == "Free to cancel until 24 hours before. Your card is charged Tue, Dec 1 at 6 PM, when free cancelling ends. If you cancel later, the late fee is $20, half the price. The $1.51 card fee isn’t given back.")
        #expect(note(method: "venmo") == "Free to cancel until 24 hours before. Cancel by then and Alex pays you back. If you cancel later, the late fee is $20, half the price.")
        #expect(note(method: "cash") == "Free to cancel until 24 hours before. If you cancel later, you still owe $20, half the price.")
        #expect(note(method: "card", timing: "at_booking") == "Free to cancel until 24 hours before. Your card is charged now. If you cancel later, the late fee is $20, half the price. The $1.51 card fee isn’t given back.")
    }

    @Test func lateCells() {
        let lateNow = iso.date(from: "2026-12-02T10:00:00-08:00")!
        #expect(note(method: "card", now: lateNow) == "It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now. If you cancel: $20 late fee, $20 back. The $1.51 card fee isn’t given back.")
        #expect(note(method: "zelle", now: lateNow) == "It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel: $20 late fee, Alex sends $20 back.")
        #expect(note(method: "cash", now: lateNow) == "It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel, you still owe $20.")
    }

    @Test func noFeeCells() {
        #expect(note(method: "card", lateFeePct: 0, cardFeeCents: 151) == "Free to cancel until it starts. Your card is charged Tue, Dec 1 at 6 PM.")
        #expect(note(method: "card", lateFeePct: 0, cardFeeCents: 151, timing: "at_booking") == "Free to cancel until it starts. Your card is charged now.")
        #expect(note(method: "venmo", lateFeePct: 0, cardFeeCents: 0) == "Free to cancel until it starts. Cancel by then and Alex pays you back.")
        #expect(note(method: "cash", lateFeePct: 0, cardFeeCents: 0) == "Free to cancel until it starts.")
    }

    @Test func boundaryStaysFreeFullPriceAndTwoKids() {
        let edge = iso.date(from: "2026-12-01T18:00:00-08:00")!
        #expect(note(method: "card", now: edge)?.hasPrefix("Free to cancel until 24 hours before.") == true)
        #expect(note(method: "card", windowHours: 48)?.hasPrefix("Free to cancel until 48 hours before.") == true)
        #expect(note(method: "card", lateFeePct: 100, cardFeeCents: 151)?.contains("the late fee is $40, the full price.") == true)
        #expect(note(method: "card", lateFeePct: 100, cardFeeCents: 151, now: iso.date(from: "2026-12-02T10:00:00-08:00")!)?.contains("nothing back.") == true)
        #expect(note(method: "card", baseCents: 8000, cardFeeCents: 270, totalCents: 8270)?.contains("the late fee is $40, half the price. The $2.70 card fee isn’t given back.") == true)
    }

    private func quote(_ json: String) throws -> CancelQuote {
        try VamoJSON.decoder().decode(CancelQuote.self, from: Data(json.utf8))
    }

    private func bill(quote: CancelQuote?, rule: String? = "Free to cancel until 24 hours before.", ids: [String] = ["b1"],
                      priceCents: Int = 6000, cardFeeCents: Int = 211, method: PayMethod = "card",
                      status: String = "confirmed") -> String? {
        BalancePayNote.note(status: status, rule: rule, quote: quote, payFor: PayFor(ids: ids, playersText: ""),
                            priceCents: priceCents, cardFeeCents: cardFeeCents, method: method, coach: "Alex")
    }

    @Test func balanceBillUsesTheBookingOwnRuleAndMoney() throws {
        let two = try quote("""
        {"version":"v1","together":{"paidCents":0,"lateFeeCents":0,"prepaidUsed":false,"back":{},"feePercent":50},"players":[
        {"playerId":"p1","name":"Mia","bookingId":"b1","money":{"paidCents":0,"lateFeeCents":0,"prepaidUsed":false,"back":{},"feePercent":50}},
        {"playerId":"p2","name":"Leo","bookingId":"b2","money":{"paidCents":0,"lateFeeCents":0,"prepaidUsed":false,"back":{},"feePercent":50}}]}
        """)
        #expect(bill(quote: two, ids: ["b1", "b2"]) == "Free to cancel until 24 hours before. Your card is charged now. If you cancel later, the late fee is $30, half the price. The $2.11 card fee isn’t given back.")
        #expect(bill(quote: two, ids: ["b1", "b2"], cardFeeCents: 0, method: "venmo") == "Free to cancel until 24 hours before. Cancel by then and Alex pays you back. If you cancel later, the late fee is $30, half the price.")
        #expect(bill(quote: two, ids: ["b1", "b2"], cardFeeCents: 0, method: "cash") == "Free to cancel until 24 hours before. If you cancel later, you still owe $30, half the price.")
        let one = try quote("""
        {"version":"v1","together":null,"players":[
        {"playerId":"p1","name":"Mia","bookingId":"b1","money":{"paidCents":0,"lateFeeCents":0,"prepaidUsed":false,"back":{},"feePercent":50}}]}
        """)
        #expect(bill(quote: one, priceCents: 3000, cardFeeCents: 106) == "Free to cancel until 24 hours before. Your card is charged now. If you cancel later, the late fee is $15, half the price. The $1.06 card fee isn’t given back.")
        #expect(bill(quote: two, ids: ["b1"], priceCents: 3000, cardFeeCents: 106) == "Free to cancel until 24 hours before. Your card is charged now. If you cancel later, the late fee is $15, half the price. The $1.06 card fee isn’t given back.")
    }

    @Test func balanceBillWithoutRuleLateFeeOrWindow() throws {
        let one = try quote("""
        {"version":"v1","together":null,"players":[
        {"playerId":"p1","name":"Mia","bookingId":"b1","money":{"paidCents":0,"lateFeeCents":0,"prepaidUsed":false,"back":{},"feePercent":50}}]}
        """)
        #expect(bill(quote: one, rule: nil) == nil)
        #expect(bill(quote: nil, rule: "Free to cancel until Mon 6 PM.") == "Free to cancel until Mon 6 PM.")
        #expect(BalancePayNote.note(status: "late_cancelled", rule: "Free to cancel until 24 hours before.", quote: one, payFor: PayFor(ids: ["b1"], playersText: ""), priceCents: 6000, cardFeeCents: 211, method: "card", coach: "Alex") == "This is the late fee for a cancelled booking.")
        let free = try quote("""
        {"version":"v1","together":null,"players":[
        {"playerId":"p1","name":"Mia","bookingId":"b1","money":{"paidCents":0,"lateFeeCents":0,"prepaidUsed":false,"back":{},"feePercent":0}}]}
        """)
        #expect(bill(quote: free) == "Free to cancel until 24 hours before. Your card is charged now.")
        let late = try quote("""
        {"version":"v1","together":null,"players":[
        {"playerId":"p1","name":"Mia","bookingId":"b1","money":{"paidCents":6000,"lateFeeCents":3000,"prepaidUsed":false,"back":{"totalCents":3000},"feePercent":50}}]}
        """)
        #expect(bill(quote: late, rule: "It’s less than 24 hours away, so it can’t be cancelled for free.") == "It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now. If you cancel: $30 late fee, $30 back. The $2.11 card fee isn’t given back.")
        #expect(bill(quote: late, rule: "It’s less than 24 hours away, so it can’t be cancelled for free.", cardFeeCents: 0, method: "venmo") == "It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel: $30 late fee, Alex sends $30 back.")
        #expect(bill(quote: late, rule: "It’s less than 24 hours away, so it can’t be cancelled for free.", cardFeeCents: 0, method: "cash") == "It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel, you still owe $30.")
    }

    @Test func theCutoffIsStrictlyAfter() {
        let start = iso.date(from: "2026-12-04T16:00:00-08:00")!
        let edge = iso.date(from: "2026-12-03T16:00:00-08:00")!
        #expect(OncePayNote.pastCutoff(startsAt: start, windowHours: 24, now: edge) == false)
        #expect(OncePayNote.pastCutoff(startsAt: start, windowHours: 24, now: edge.addingTimeInterval(1)) == true)
        #expect(OncePayNote.cardChargedNow(timing: "day_before", startsAt: start, windowHours: 24, now: edge) == false)
        #expect(OncePayNote.cardChargedNow(timing: "day_before", startsAt: start, windowHours: 24, now: edge.addingTimeInterval(1)) == true)
        #expect(OncePayNote.cardChargedNow(timing: "after_session", startsAt: start, windowHours: 24, now: edge.addingTimeInterval(1)) == false)
        #expect(OncePayNote.cardChargedNow(timing: "at_booking", startsAt: start, windowHours: 24, now: edge) == true)
    }

    @Test(.enabled(if: !OncePayNoteTests.source("SessionScreen.swift").isEmpty)) func theBookButtonAsksTheSameChargeQuestion() {
        #expect(Self.source("SessionScreen.swift").contains("OncePayNote.cardChargedNow(timing: chosen?.cardTiming ?? \"at_booking\", startsAt: page.session.startsAt, windowHours: page.session.cancelWindowHours)"))
    }

    @Test(.enabled(if: !OncePayNoteTests.source("PackPaySheet.swift").isEmpty)) func theBalanceNoteTakesTheBookingOwnNumbers() {
        #expect(Self.source("PackPaySheet.swift").contains("rule: detail.cancelTerms?.rule, quote: detail.cancelQuote, payFor: detail.payFor, priceCents: detail.payByCard?.amountCents ?? detail.balanceDueCents ?? detail.howToPay?.amountCents ?? 0, cardFeeCents: detail.payByCard?.processingFeeCents ?? 0"))
    }

}
