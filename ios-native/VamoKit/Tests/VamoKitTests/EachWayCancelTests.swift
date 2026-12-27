import Foundation
import Testing
@testable import VamoKit

struct EachWayCancelTests {
    static func money(paid: Int, received: Int = 0, comes: Int = 0, charged: Int? = nil, reported: Int? = nil, fee: Int, cardKept: Int = 0, remaining: Int? = nil, prepaid: Bool = false, _ lines: [(String, String?, Int)]) throws -> CancelMoney {
        let back = lines.map { #"{"way":"\#($0.0)","method":\#($0.1.map { "\"\($0)\"" } ?? "null"),"priceCents":\#($0.2),"cardFeeCents":0,"lessons":0}"# }.joined(separator: ",")
        let total = lines.reduce(0) { $0 + $1.2 }
        let ways = lines.filter { $0.0 != "nothing" }.map { #"{"way":"\#($0.0)","cents":\#($0.2)}"# }.joined(separator: ",")
        func opt(_ value: Int?) -> String { value.map(String.init) ?? "null" }
        return try VamoJSON.decoder().decode(CancelMoney.self, from: Data("""
            {"freeUntil":"2026-12-14T17:00:00.000Z","freeBecause":null,"paidCents":\(paid),"chargedCents":\(opt(charged)),"owedCents":30000,"reportedCents":\(opt(reported)),"lateFeeCents":\(fee),
             "cardFeeKeptCents":\(cardKept),"prepaidUsed":\(prepaid),"back":{"totalCents":\(total),"lines":[\(back)]},"receivedCents":\(received),"comesBackCents":\(comes),"backByWay":[\(ways)],"windowHours":24,"feePercent":50,"started":false,"remainingBillCents":\(opt(remaining))}
            """.utf8))
    }

    static func camp(_ money: CancelMoney) -> [String] {
        let q = CampWholeCancel.question(money: money, coachFirst: "Alex", timeZone: "America/Los_Angeles", now: Date(timeIntervalSince1970: 1_797_300_000), forLabel: "Dec 21 and Dec 23")
        return q.lines.map { "\($0.label) \($0.value)" } + [q.button]
    }

    static func lesson(_ money: CancelMoney) -> [String] {
        let scope = MoveCancelScope(kind: "group", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Group lesson", count: 2)
        let q = MoveCancelTable.question(money: money, scope: scope)
        return q.lines.map { "\($0.label) \($0.value)" } + [q.button]
    }

    @Test func aCampBillThatWasPartlyPaidSaysEachWay() throws {
        #expect(try Self.camp(Self.money(paid: 15000, received: 15000, comes: 7500, fee: 15000, remaining: 7500, [("coach_sends", "venmo", 7500), ("off_bill", nil, 7500)]))
            == ["Paid $150", "Late fee $150", "Alex sends back $75", "Comes off your bill $75", "Remaining camp bill $75 before card fee", "Cancel and get $75 back"])
        #expect(try Self.camp(Self.money(paid: 30000, received: 30479, comes: 15000, charged: 30479, fee: 15000, cardKept: 479, [("card", nil, 7500), ("coach_sends", "venmo", 7500)]))
            == ["Paid $304.79", "Late fee $150", "Card fee $4.79 · not given back", "Back to your card $75", "Alex sends back $75", "Cancel and get $150 back"])
        #expect(try Self.camp(Self.money(paid: 0, reported: 15000, fee: 15000, remaining: 7500, [("if_arrived", "venmo", 7500), ("off_bill", nil, 7500)]))
            == ["Reported by Venmo $150 · waiting for Alex", "Late fee $150", "Alex sends back, if it arrived $75", "Comes off your bill $75", "Remaining camp bill $75 before card fee", "Cancel with a $150 late fee"])
        #expect(try Self.camp(Self.money(paid: 15000, received: 15000, comes: 7500, reported: 15000, fee: 15000, [("coach_sends", "venmo", 7500), ("if_arrived", "venmo", 7500)]))
            == ["Paid $150", "Reported by Venmo $150 · waiting for Alex", "Late fee $150", "Alex sends back $75", "Alex sends back, if it arrived $75", "Cancel and get $75 back"])
    }

    @Test func aClassNeverPromisesMoreThanWhatComesBack() throws {
        #expect(try Self.lesson(Self.money(paid: 3000, received: 3000, comes: 1500, charged: 3000, fee: 3000, [("coach_sends", "venmo", 1500), ("off_bill", "venmo", 1500)]))
            == ["Paid $30", "Late fee $30", "Alex sends back $15", "Comes off your bill $15", "Cancel and get $15 back"])
        #expect(try Self.lesson(Self.money(paid: 3000, charged: 3000, reported: 3000, fee: 3000, [("if_arrived", "venmo", 1500), ("off_bill", "venmo", 1500)]))
            == ["Reported by Venmo $30 · waiting for Alex", "Late fee $30", "Alex sends back, if it arrived $15", "Comes off your bill $15", "Cancel with a $30 late fee"])
    }

    @Test func aPaidChildBesideACardThatIsNotChargedYetIsNamed() throws {
        func free(_ lines: String) throws -> String? {
            let money = try VamoJSON.decoder().decode(CancelMoney.self, from: Data("""
                {"freeUntil":"2026-12-14T17:00:00.000Z","freeBecause":"rule","paidCents":3000,"lateFeeCents":0,"cardFeeKeptCents":0,"prepaidUsed":false,"back":{"totalCents":3000,"lines":[\(lines)]},"windowHours":24,"feePercent":50,"started":false,"remainingBillCents":null}
                """.utf8))
            return MoveCancelTable.question(money: money, scope: MoveCancelScope(kind: "group", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Group lesson", count: 2)).sentence
        }
        let later = #"{"way":"not_charged","method":null,"priceCents":3000,"cardFeeCents":0,"lessons":0}"#
        #expect(try free(#"{"way":"coach_sends","method":"venmo","priceCents":3000,"cardFeeCents":0,"lessons":0},"# + later) == "Alex sends $30 back by Venmo. The planned $30 card charge is dropped.")
        #expect(try free(later)?.hasPrefix("Nothing was paid, and the card charge on") == true)
    }

    @Test func theAppNeverAddsUpByItself() throws {
        let odd = try Self.lesson(Self.money(paid: 3000, received: 2999, comes: 1501, charged: 3000, fee: 3000, [("coach_sends", "venmo", 1500), ("off_bill", "venmo", 1500)]))
        #expect(odd.first == "Paid $29.99" && odd.last == "Cancel and get $15.01 back")
    }

    @Test func oneWayStaysAsItWas() throws {
        #expect(try Self.lesson(Self.money(paid: 3000, charged: 3000, fee: 1500, [("coach_sends", "venmo", 1500), ("nothing", nil, 0)])).last == "Cancel and get $15 back")
        #expect(try Self.lesson(Self.money(paid: 3000, charged: 3000, fee: 1500, prepaid: true, [("coach_sends", "venmo", 1500), ("nothing", nil, 0)])) == ["Paid $30", "Late fee $15", "Alex sends back $15", "Cancel and get $15 back"])
        #expect(try Self.lesson(Self.money(paid: 0, fee: 1500, prepaid: true, [("off_bill", "venmo", 1500), ("nothing", nil, 0)])) == ["Late fee $15", "Cancel and still pay $15"])
        #expect(try Self.lesson(Self.money(paid: 0, fee: 0, prepaid: true, [("nothing", nil, 0)])) == ["Cancel and use up the lesson"])
    }
}
