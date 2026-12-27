import Foundation
import Testing
@testable import VamoKit

struct CampBillKidTests {
    private let zone = "America/Los_Angeles"
    private let iso = ISO8601DateFormatter()

    private func player(name: String, freeUntil: String?, feePercent: Int?) throws -> CancelQuotePlayer {
        let free = freeUntil.map { "\"\($0)\"" } ?? "null"
        let pct = feePercent.map(String.init) ?? "null"
        return try VamoJSON.decoder().decode(CancelQuotePlayer.self, from: Data("""
{"playerId":"p-\(name)","name":"\(name)","bookingId":null,"registrationId":null,"feeLines":null,
 "money":{"freeUntil":\(free),"freeBecause":null,"paidCents":0,"owedCents":null,"lateFeeCents":0,"cardFeeKeptCents":0,"prepaidUsed":false,"back":{"totalCents":0,"lines":[]},"windowHours":null,"feePercent":\(pct),"started":false,"remainingBillCents":null,"chargeAt":null}}
""".utf8))
    }

    private func part(child: String, day: String, amount: Int, fee: Int = 0) -> RegistrationBillPart {
        RegistrationBillPart(child: child, day: day, dayId: "d-\(day)-\(child)", amountCents: amount, lateFeeCents: fee)
    }

    private func world() throws -> (players: [CancelQuotePlayer], parts: [RegistrationBillPart]) {
        let players = try [
            player(name: "Noah Kim", freeUntil: "2026-12-16T09:00:00-08:00", feePercent: 50),
            player(name: "Leo Kim", freeUntil: "2026-12-14T09:00:00-08:00", feePercent: 50),
        ]
        let parts = [
            part(child: "Noah Kim", day: "2026-12-23", amount: 7500),
            part(child: "Leo Kim", day: "2026-12-21", amount: 7500),
            part(child: "Leo Kim", day: "2026-12-23", amount: 7500),
        ]
        return (players, parts)
    }

    @Test func differentFreeDaysGetOneLineEach() throws {
        let w = try world()
        let now = iso.date(from: "2026-12-10T10:00:00-08:00")!
        let lines = try #require(CampSignupTerms.billKidLines(players: w.players, parts: w.parts, refundFullDaysBefore: 7,
                                                               paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "venmo", now: now))
        #expect(lines.count == 2)
        #expect(lines[0] == "Leo: free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $75. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.")
        #expect(lines[1] == "Noah: free to cancel until Wed, Dec 16 at 9 AM. After that, Alex sends half the price back: $37.50. From Wed, Dec 23 at 9 AM, when Noah’s first day starts, nothing comes back.")
    }

    private func child(_ name: String, days: [(day: String, status: String)], until: String?, because: String? = nil, percent: Int = 50) throws -> CancelQuotePlayer {
        let listed = days.map { "{\"id\":\"d-\($0.day)\",\"date\":\"2026-12-\($0.day)\",\"startsAt\":\"2026-12-\($0.day)T17:00:00.000Z\",\"endsAt\":\"2026-12-\($0.day)T20:00:00.000Z\",\"status\":\"\($0.status)\",\"seatsTaken\":1,\"canCancel\":true}" }
        let (free, reason) = (until.map { "\"2026-12-\($0)T17:00:00.000Z\"" } ?? "null", because.map { "\"\($0)\"" } ?? "null")
        return try VamoJSON.decoder().decode(CancelQuotePlayer.self, from: Data("""
{"playerId":"p-\(name)","name":"\(name)","feeLines":[],"days":[\(listed.joined(separator: ","))],
 "money":{"freeUntil":\(free),"freeBecause":\(reason),"paidCents":0,"lateFeeCents":0,"cardFeeKeptCents":0,"prepaidUsed":false,"back":{"totalCents":0,"lines":[]},"windowHours":168,"feePercent":\(percent),"started":false}}
""".utf8))
    }

    private func starts(_ player: CancelQuotePlayer) -> String? { CampSignupTerms.start(of: player).map { iso.string(from: $0) } }

    @Test func theCampStartsWithTheFirstDayOfAnyChildOnTheBill() throws {
        let noah = try child("Noah Kim", days: [("23", "scheduled")], until: "16")
        let leo = try child("Leo Kim", days: [("21", "scheduled")], until: "14")
        #expect(CampSignupTerms.billStart(players: [noah, leo]).map { iso.string(from: $0) } == "2026-12-21T17:00:00Z")
        #expect(CampSignupTerms.billStart(players: [leo, noah]).map { iso.string(from: $0) } == "2026-12-21T17:00:00Z")
        #expect(CampSignupTerms.billStart(players: []) == nil)
        #expect(starts(noah) == "2026-12-23T17:00:00Z")
        #expect(starts(try child("Leo Kim", days: [("23", "scheduled")], until: "14")) == "2026-12-21T17:00:00Z")
        #expect(starts(try child("Leo Kim", days: [("20", "scheduled"), ("23", "scheduled")], until: "14")) == "2026-12-20T17:00:00Z")
        #expect(starts(try child("Leo Kim", days: [("21", "cancelled"), ("23", "scheduled")], until: "16")) == "2026-12-23T17:00:00Z")
        #expect(starts(try child("Leo Kim", days: [("24", "scheduled")], until: "24", because: "coach_moved")) == "2026-12-24T17:00:00Z")
        #expect(starts(try child("Leo Kim", days: [("23", "scheduled")], until: "23", because: "no_fee", percent: 0)) == "2026-12-23T17:00:00Z")
        let lines = CampSignupTerms.billKidLines(players: [noah, try child("Leo Kim", days: [("20", "scheduled")], until: "14")],
                                                 parts: [part(child: "Noah Kim", day: "2026-12-23", amount: 7500), part(child: "Leo Kim", day: "2026-12-20", amount: 7500)],
                                                 refundFullDaysBefore: 7, paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "venmo", now: iso.date(from: "2026-12-10T10:00:00-08:00")!)
        #expect(lines?.first == "Leo: free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $37.50. From Sun, Dec 20 at 9 AM, when the camp starts, nothing comes back.")
    }

    @Test func sameDaySingleAndFeeOnlyFallBack() throws {
        let now = iso.date(from: "2026-12-10T10:00:00-08:00")!
        let same = try [
            player(name: "Noah Kim", freeUntil: "2026-12-14T09:00:00-08:00", feePercent: 50),
            player(name: "Leo Kim", freeUntil: "2026-12-14T09:00:00-08:00", feePercent: 50),
        ]
        let parts = [
            part(child: "Noah Kim", day: "2026-12-21", amount: 7500),
            part(child: "Leo Kim", day: "2026-12-21", amount: 7500),
        ]
        #expect(CampSignupTerms.billKidLines(players: same, parts: parts, refundFullDaysBefore: 7, paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "venmo", now: now) == nil)
        let w = try world()
        #expect(CampSignupTerms.billKidLines(players: [w.players[0]], parts: w.parts, refundFullDaysBefore: 7, paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "venmo", now: now) == nil)
        let feeOnly = [
            part(child: "Noah Kim", day: "2026-12-23", amount: 7500),
            part(child: "Leo Kim", day: "2026-12-21", amount: 2000, fee: 2000),
            part(child: "Leo Kim", day: "2026-12-23", amount: 1000, fee: 1000),
        ]
        #expect(CampSignupTerms.billKidLines(players: w.players, parts: feeOnly, refundFullDaysBefore: 7, paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "venmo", now: now) == nil)
    }

    @Test func cardHeadsEachLine() throws {
        let w = try world()
        let now = iso.date(from: "2026-12-10T10:00:00-08:00")!
        let lines = try #require(CampSignupTerms.billKidLines(players: w.players, parts: w.parts, refundFullDaysBefore: 7,
                                                               paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "card", now: now))
        #expect(lines.count == 3)
        #expect(lines[0] == "Your card is charged now.")
        #expect(lines[1].hasPrefix("Leo: free to cancel until Mon, Dec 14 at 9 AM."))
    }

    @Test func lateFeesStayOutOfThePrice() throws {
        let w = try world()
        let now = iso.date(from: "2026-12-10T10:00:00-08:00")!
        let mixed = [
            part(child: "Noah Kim", day: "2026-12-21", amount: 7500),
            part(child: "Noah Kim", day: "2026-12-23", amount: 7500),
            part(child: "Leo Kim", day: "2026-12-21", amount: 7500),
            part(child: "Leo Kim", day: "2026-12-23", amount: 7500, fee: 7500),
        ]
        let lines = try #require(CampSignupTerms.billKidLines(players: w.players, parts: mixed, refundFullDaysBefore: 7,
                                                               paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "venmo", now: now))
        #expect(lines.count == 2)
        #expect(lines[0].contains("half the price back: $37.50."))
        #expect(lines[1].contains("half the price back: $75."))
        #expect(CampSignupTerms.billPriceExcludingFees(parts: mixed, fallbackCents: 30000) == 22500)
        #expect(CampSignupTerms.billPriceExcludingFees(parts: nil, fallbackCents: 22500) == 22500)
    }

    @Test func endedFreeWindowSaysSo() throws {
        let w = try world()
        let now = iso.date(from: "2026-12-15T10:00:00-08:00")!
        let lines = try #require(CampSignupTerms.billKidLines(players: w.players, parts: w.parts, refundFullDaysBefore: 7,
                                                               paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "venmo", now: now))
        #expect(lines[0].hasPrefix("Leo: free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, "))
        #expect(lines[1].hasPrefix("Noah: free to cancel until Wed, Dec 16 at 9 AM."))
    }

    @Test func cashOwesAllOfItAfterTheStart() throws {
        let w = try world()
        let now = iso.date(from: "2026-12-10T10:00:00-08:00")!
        let lines = try #require(CampSignupTerms.billKidLines(players: w.players, parts: w.parts, refundFullDaysBefore: 7,
                                                               paidCents: 0, timeZone: zone, coachFirst: "Alex", method: "cash", now: now))
        #expect(lines[0] == "Leo: free to cancel until Mon, Dec 14 at 9 AM. After that, you still owe $75. From Mon, Dec 21 at 9 AM, when the camp starts, you owe all of it.")
    }

    @Test func cardTellsTheChargeOncePerChildAtEveryPercentage() throws {
        let befores = iso.date(from: "2026-12-10T10:00:00-08:00")!
        let after = iso.date(from: "2026-12-17T10:00:00-08:00")!
        for pct in [0, 25, 50, 100] {
            let players = try [
                player(name: "Noah Kim", freeUntil: "2026-12-16T09:00:00-08:00", feePercent: pct),
                player(name: "Leo Kim", freeUntil: "2026-12-14T09:00:00-08:00", feePercent: pct),
            ]
            let parts = [
                part(child: "Noah Kim", day: "2026-12-23", amount: 7500),
                part(child: "Leo Kim", day: "2026-12-21", amount: 7500),
                part(child: "Leo Kim", day: "2026-12-23", amount: 7500),
            ]
            for method in ["card", "venmo", "zelle", "cash"] {
                for now in [befores, after] {
                    let lines = CampSignupTerms.billKidLines(players: players, parts: parts, refundFullDaysBefore: 7,
                                                             paidCents: 0, timeZone: zone, coachFirst: "Alex", method: method, now: now)?.joined(separator: "\n") ?? ""
                    #expect(lines.components(separatedBy: "Your card is charged now.").count - 1 == (method == "card" ? 1 : 0), "\(pct) \(method)")
                }
            }
        }
    }
}
