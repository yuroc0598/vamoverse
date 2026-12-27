import Foundation
import Testing
@testable import VamoKit

struct PayOptionTimingTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    @Test func theDetailKeepsFeeAndTimingWhenNoServerSentenceStands() {
        #expect(PayOptionDetail.line(showsFee: true, timing: "Your card is charged now.", feeText: "No fee") == "Your card is charged now. · No fee")
        #expect(PayOptionDetail.line(showsFee: false, timing: "Charged the day before each lesson", feeText: "No fee") == "Charged the day before each lesson")
    }

    @Test func theTimingResolvesEachSettingWithoutAServerSentence() {
        #expect(PayOptionDetail.timing(showsTiming: true, timingText: nil, cardTiming: "at_booking") == nil)
        #expect(PayOptionDetail.timing(showsTiming: true, timingText: nil, cardTiming: "after_session") == "Card after the lesson")
        #expect(PayOptionDetail.timing(showsTiming: true, timingText: nil, cardTiming: "day_before") == "Charged the day before each lesson")
        #expect(PayOptionDetail.timing(showsTiming: true, timingText: "Your card is charged now.", cardTiming: "day_before") == "Your card is charged now.")
    }

    @Test func theTimingIsGoneForEachSettingWithAServerSentenceAndTheFeeStays() {
        for setting in ["at_booking", "after_session", "day_before"] {
            #expect(PayOptionDetail.timing(showsTiming: false, timingText: nil, cardTiming: setting) == nil)
            #expect(PayOptionDetail.timing(showsTiming: false, timingText: "Your card is charged now.", cardTiming: setting) == nil)
        }
        #expect(PayOptionDetail.line(showsFee: true, timing: nil, feeText: "Card fee $1.20") == "Card fee $1.20")
    }

    @Test func theChargedAfterSentenceKeepsItsFee() {
        #expect(PayOptionDetail.line(showsFee: true, timing: "Nothing is charged now. $90 is charged after the lesson.", feeText: "No fee") == "Nothing is charged now. $90 is charged after the lesson. · No fee")
    }

    @Test(.enabled(if: !PayOptionTimingTests.source("PaymentViews.swift").isEmpty)) func thePickerGatesItsTimingOnShowsTiming() {
        let views = Self.source("PaymentViews.swift")
        #expect(views.contains("var showsTiming = true"))
        #expect(views.contains("PayOptionDetail.timing(showsTiming: showsTiming, timingText: option.timingText, cardTiming: option.cardTiming)"))
        #expect(views.contains("PayOptionDetail.line(showsFee: showsFee, timing: timing, feeText: PayText.fee(option.processingFeeCents))"))
    }

    @Test(.enabled(if: !PayOptionTimingTests.source("AvailabilityBookScreen.swift").isEmpty)) func thePagesWithAServerSentenceHideTheTiming() {
        #expect(Self.source("AvailabilityBookScreen.swift").contains("showsTiming: slotQuote?.terms?.sentences[\"card\"] == nil"))
        let session = Self.source("SessionScreen.swift")
        #expect(session.contains("showsTiming: oncePayNote == nil"))
        #expect(session.contains("PayOptionPicker(options: wPayOptions") && session.contains("showsTiming: false"))
        #expect(Self.source("AcceptPaySheet.swift").contains("showsTiming: sentences[method ?? \"\"] == nil"))
        #expect(Self.source("OfferTakeSheet.swift").contains("showsTiming: sentences[method ?? \"\"] == nil"))
    }

    @Test(.enabled(if: !PayOptionTimingTests.source("BookingScreen.swift").isEmpty)) func thePagesWithoutAServerSentenceKeepTheTiming() {
        #expect(!Self.source("BookingScreen.swift").contains("showsTiming"))
        #expect(!Self.source("PackPaySheet.swift").contains("showsTiming"))
        #expect(!Self.source("EventSignup.swift").contains("showsTiming"))
    }

    @Test func thePaidFeeWordsIncludeRatherThanAdd() {
        #expect(Labels.shared.pay("feeLine", ["fee": "$2.11"]) == "includes $2.11 card fee")
        #expect(Labels.shared.feeLine(211) == "+ $2.11 card fee")
        #expect(BookingPaymentLines.make(paidCents: 6211, refundedCents: 0, paymentStatus: "paid", payMethod: "card", feeCents: 211).fee == "includes $2.11 card fee")
        #expect(BookingPaymentLines.make(paidCents: 6211, refundedCents: 0, paymentStatus: "paid", payMethod: "card", feeCents: 0).fee == nil)
        #expect(BookingPaymentLines.make(paidCents: 6211, refundedCents: 0, paymentStatus: "paid", payMethod: "card").fee == nil)
        let partial = BookingPaymentLines.make(paidCents: 6211, refundedCents: 2000, paymentStatus: "paid", payMethod: "card", feeCents: 211)
        #expect(partial.paid == "Paid $62.11 · $20 refunded")
        #expect(partial.fee == "includes $2.11 card fee")
    }

    @Test(.enabled(if: !PayOptionTimingTests.source("BookingScreen.swift").isEmpty)) func thePaidLinesUseTheIncludesWordsAndTheUnpaidKeepThePlus() {
        let booking = Self.source("BookingScreen.swift")
        #expect(booking.contains("Labels.shared.pay(\"feeLine\", [\"fee\": VamoFormat.money(detail.paidFeeCents ?? 0)])"))
        #expect(!booking.contains("feeLine(detail.paidFeeCents"))
        #expect(Self.source("PaymentViews.swift").contains("Labels.shared.feeLine(quote.processingFeeCents)"))
    }
}
