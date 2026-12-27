import Foundation
import Testing
@testable import VamoKit

struct TakeoffMoneyTests {
    private static func day(_ lines: String, refunded: Int = 0) throws -> TakeoffDayPreview {
        let back = lines.isEmpty ? "" : #","back":{"totalCents":0,"lines":[\#(lines)]}"#
        return try VamoJSON.decoder().decode(TakeoffDayPreview.self, from: Data(#"{"dayId":"evd_1","dayLabel":"Sat, Jan 16","shareCents":7500,"refundedCents":\#(refunded)\#(back)}"#.utf8))
    }

    private static func line(_ way: String, _ price: Int, fee: Int = 0, method: String? = nil) -> String {
        #"{"way":"\#(way)","method":\#(method.map { "\"\($0)\"" } ?? "null"),"priceCents":\#(price),"cardFeeCents":\#(fee),"lessons":0}"#
    }

    @Test func aDaySaysWhoGetsWhatBackAndHow() throws {
        #expect(try Self.day(Self.line("coach_sends", 7500, method: "venmo")).moneyText == "You send $75 back by Venmo.")
        #expect(try Self.day(Self.line("coach_sends", 7500, method: "zelle")).moneyText == "You send $75 back by Zelle.")
        #expect(try Self.day(Self.line("coach_sends", 15000, method: "cash")).moneyText == "You send $150 back in cash.")
        #expect(try Self.day(Self.line("card", 7500, fee: 239), refunded: 7739).moneyText == "$77.39 goes back to the card ($75 + $2.39 card fee).")
        #expect(try Self.day(Self.line("card", 7500), refunded: 7500).moneyText == "$75 goes back to the card.")
        #expect(try Self.day(Self.line("off_bill", 7500)).moneyText == "$75 comes off the open bill.")
        #expect(try Self.day(Self.line("not_charged", 7500)).moneyText == "The card isn't charged.")
        #expect(try Self.day(Self.line("nothing", 0)).moneyText == "Hadn't paid. Nothing goes back.")
    }

    @Test func aReportThatIsNotConfirmedIsNotPromisedBack() throws {
        let day = try Self.day([Self.line("if_arrived", 7500, method: "venmo"), Self.line("off_bill", 7500)].joined(separator: ","))
        #expect(day.moneyText == "Reported $75. If it arrived, you send $75 back. $75 comes off the open bill.")
    }

    @Test func anOlderServerWithoutTheSplitKeepsTheOldLine() throws {
        #expect(try Self.day("", refunded: 7739).moneyText == "$77.39 back")
    }
}
