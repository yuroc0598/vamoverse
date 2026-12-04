import Foundation
import Testing
@testable import VamoKit

struct BookingPayLineTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func row(status: String = "confirmed", method: String? = "card", timing: String? = "after_session", payment: String = "due", price: Int = 9000, priceText: String? = "$90 · Card", endsInSeconds: Double = 3600, flag: Any? = true) throws -> MyBooking {
        let base = try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.parent.json" })
        let rows = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: (try JSONSerialization.jsonObject(with: base.data) as? [String: Any] ?? [:])["data"] ?? [])) as? [[String: Any]] ?? []
        var first = try #require(rows.first)
        first["status"] = status
        first["payMethod"] = method ?? NSNull()
        first["cardTiming"] = timing ?? NSNull()
        first["paymentStatus"] = payment
        first["priceCents"] = price
        first["priceText"] = priceText ?? NSNull()
        if let flag { first["canShowPayerCardStatus"] = flag } else { first.removeValue(forKey: "canShowPayerCardStatus") }
        var session = try #require(first["session"] as? [String: Any])
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        session["startsAt"] = iso.string(from: now.addingTimeInterval(endsInSeconds - 3600))
        session["endsAt"] = iso.string(from: now.addingTimeInterval(endsInSeconds))
        first["session"] = session
        let data = try JSONSerialization.data(withJSONObject: first)
        return try VamoJSON.decoder().decode(MyBooking.self, from: data)
    }

    @Test func aCardBookingThatIsAuthoritativelyDeferredShowsCardChargedAfterTheLesson() throws {
        for payment in ["due", "none"] {
            let item = try row(timing: "after_session", payment: payment)
            #expect(BookingPayLine.kind(item, now: now) == .deferredCard)
            #expect(BookingPayLine.text(item, now: now) == "$90 · Card · charged after the lesson")
        }
        #expect(BookingPayLine.deferredCard == "Card · charged after the lesson")
    }

    @Test func aCardBookingThatIsAuthoritativelyPaidShowsPaidByCardOnlyThen() throws {
        for timing in ["at_booking", "after_session", nil] as [String?] {
            let item = try row(timing: timing, payment: "paid")
            #expect(BookingPayLine.kind(item, now: now) == .paidByCard)
            #expect(BookingPayLine.text(item, now: now) == "$90 · Paid by card")
        }
        let attended = try row(status: "attended", timing: "after_session", payment: "paid")
        #expect(BookingPayLine.text(attended, now: now) == "$90 · Paid by card")
        #expect(BookingPayLine.paidByCard == "Paid by card")
    }

    @Test func heldChargingFailedRefundedDisputedAndOtherStatesKeepTheServersLineUnchanged() throws {
        for payment in ["charging", "failed", "refunded", "disputed", "waived", "credit", "paid_external", "mystery", ""] {
            let item = try row(timing: "after_session", payment: payment)
            #expect(BookingPayLine.kind(item, now: now) == .unchanged && BookingPayLine.text(item, now: now) == "$90 · Card", "\(payment)")
        }
        for status in ["held", "invited", "requested", "waitlisted", "offered", "cancelled", "late_cancelled", "no_show", "declined", "mystery"] {
            let deferred = try row(status: status, timing: "after_session", payment: "due")
            let paid = try row(status: status, timing: "at_booking", payment: "paid")
            #expect(BookingPayLine.kind(deferred, now: now) == .unchanged && BookingPayLine.kind(paid, now: now) == .unchanged, "\(status)")
            #expect(BookingPayLine.text(deferred, now: now) == "$90 · Card")
        }
    }

    @Test func nothingIsInferredFromConfirmedAlonePriceZeroNullOrAnotherTiming() throws {
        let atBookingDue = try row(timing: "at_booking", payment: "due")
        let dayBefore = try row(timing: "day_before", payment: "due")
        let noTiming = try row(timing: nil, payment: "due")
        let zero = try row(timing: "after_session", payment: "due", price: 0)
        let nullText = try row(timing: "after_session", payment: "due", priceText: nil)
        for item in [atBookingDue, dayBefore, noTiming, zero] {
            #expect(BookingPayLine.kind(item, now: now) == .unchanged)
        }
        #expect(BookingPayLine.text(atBookingDue, now: now) == "$90 · Card" && BookingPayLine.text(dayBefore, now: now) == "$90 · Card" && BookingPayLine.text(noTiming, now: now) == "$90 · Card")
        #expect(BookingPayLine.text(nullText, now: now) == nil && BookingPayLine.kind(nullText, now: now) == .unchanged)
    }

    @Test func otherMethodsAndTheServersOwnShownMethodAreNeverRelabelled() throws {
        for method in ["venmo", "zelle", "cash"] {
            let item = try row(method: method, timing: "after_session", payment: "paid", priceText: "$90 · \(method.capitalized)")
            #expect(BookingPayLine.kind(item, now: now) == .unchanged && BookingPayLine.text(item, now: now) == "$90 · \(method.capitalized)")
        }
        let sentByVenmo = try row(method: "card", timing: "after_session", payment: "due", priceText: "$90 · Venmo")
        #expect(BookingPayLine.kind(sentByVenmo, now: now) == .unchanged && BookingPayLine.text(sentByVenmo, now: now) == "$90 · Venmo")
        let noMethod = try row(method: nil, timing: "after_session", payment: "due", priceText: nil)
        #expect(BookingPayLine.kind(noMethod, now: now) == .unchanged)
        let package = try row(method: "card", timing: "after_session", payment: "credit", priceText: "$90 · Package")
        #expect(BookingPayLine.kind(package, now: now) == .unchanged && BookingPayLine.text(package, now: now) == "$90 · Package")
    }

    @Test func theAmountPrefixComesFromTheServersOwnLineAndOnlyTheMethodSegmentChanges() throws {
        let item = try row(timing: "after_session", payment: "due", price: 3550, priceText: "$35.50 · Card")
        #expect(BookingPayLine.text(item, now: now) == "$35.50 · Card · charged after the lesson")
        let paid = try row(timing: "at_booking", payment: "paid", price: 3550, priceText: "$35.50 · Card")
        #expect(BookingPayLine.text(paid, now: now) == "$35.50 · Paid by card")
    }

    @Test func recordedRowsFromBeforeTheFlagKeepTheirCaptionAndRowsWithTheFlagMapByTheirOwnFields() throws {
        for role in ["parent", "player", "coach", "hitter"] {
            let fixture = try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.\(role).json" })
            let rows = try FixtureTests.decode(fixture.data, as: [MyBooking].self)
            for item in rows {
                let text = BookingPayLine.text(item, now: now)
                #expect(text == nil || !text!.isEmpty)
                switch BookingPayLine.kind(item, now: now) {
                case .paidByCard:
                    #expect(item.booking.payMethod == "card" && item.booking.paymentStatus == "paid" && text?.hasSuffix(" · Paid by card") == true)
                case .deferredCard:
                    #expect(item.booking.cardTiming == "after_session" && item.booking.paymentStatus != "paid" && text?.hasSuffix(" · Card · charged after the lesson") == true)
                case .unchanged:
                    #expect(text == item.priceText)
                }
            }
        }
        let parent = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.parent.json" }).data, as: [MyBooking].self)
        #expect(parent.allSatisfy { $0.canShowPayerCardStatus == nil })
        #expect(parent.allSatisfy { BookingPayLine.text($0, now: now) == $0.priceText })
        let cardPaid = try #require(parent.first { $0.booking.payMethod == "card" })
        #expect(BookingPayLine.text(cardPaid, now: now) == "$90 · Card")
        let others = parent.filter { $0.booking.payMethod != "card" }
        #expect(!others.isEmpty)
    }

    @Test func theFlagDecodesAsAnOptionalAdditiveFieldAndOnlyARealBooleanCounts() throws {
        let yes = try row(flag: true), no = try row(flag: false), missing = try row(flag: nil)
        #expect(yes.canShowPayerCardStatus == true && no.canShowPayerCardStatus == false && missing.canShowPayerCardStatus == nil)
        for bad: Any in ["true", 1, 0, "yes", NSNull(), ["a": 1], [true]] {
            let item = try row(flag: bad)
            #expect(item.canShowPayerCardStatus == nil, "\(bad)")
            #expect(BookingPayLine.text(item, now: now) == "$90 · Card", "\(bad)")
        }
    }

    @Test func withoutAViewerAuthoritativePayerFlagTheServersCaptionIsNeverChanged() throws {
        for flag in [nil, false] as [Bool?] {
            let deferred = try row(timing: "after_session", payment: "due", flag: flag)
            let paid = try row(timing: "at_booking", payment: "paid", flag: flag)
            for item in [deferred, paid] {
                #expect(BookingPayLine.kind(item, now: now) == .unchanged)
                #expect(BookingPayLine.text(item, now: now) == "$90 · Card")
            }
        }
        let deferred = try row(timing: "after_session", payment: "due"), paid = try row(timing: "at_booking", payment: "paid")
        #expect(BookingPayLine.text(deferred, now: now) == "$90 · Card · charged after the lesson")
        #expect(BookingPayLine.text(paid, now: now) == "$90 · Paid by card")
    }

    @Test func aTrueFlagDoesNotRelaxThePaymentAndTimingChecksItOnlyMeansTheViewerIsTheBookerOrGuardian() throws {
        for payment in ["charging", "failed", "refunded", "disputed", "waived", "credit", "paid_external", "mystery"] {
            let item = try row(timing: "after_session", payment: payment, flag: true)
            #expect(BookingPayLine.text(item, now: now) == "$90 · Card", "\(payment)")
        }
        let atBooking = try row(timing: "at_booking", payment: "due", flag: true)
        let dayBefore = try row(timing: "day_before", payment: "due", flag: true)
        let held = try row(status: "held", timing: "after_session", payment: "due", flag: true)
        let other = try row(method: "venmo", timing: "after_session", payment: "due", priceText: "$90 · Venmo", flag: true)
        for item in [atBooking, dayBefore, held, other] {
            #expect(BookingPayLine.kind(item, now: now) == .unchanged)
        }
        let ended = try row(timing: "after_session", payment: "due", endsInSeconds: -60, flag: true)
        #expect(BookingPayLine.kind(ended, now: now) == .unchanged)
    }

    @Test func localizedOrNonMatchingServerTextIsNeverRewritten() throws {
        for text in ["$90 · Tarjeta", "$90 · card", "$90 · Card ", "$90", "Card", "$90 · Credit card", "$90 · Card · extra", ""] {
            let item = try row(timing: "after_session", payment: "due", priceText: text)
            #expect(BookingPayLine.kind(item, now: now) == .unchanged, "\(text)")
            #expect(BookingPayLine.text(item, now: now) == text, "\(text)")
            let paid = try row(timing: "at_booking", payment: "paid", priceText: text)
            #expect(BookingPayLine.text(paid, now: now) == text, "\(text)")
        }
    }

    @Test func onceTheLessonHasEndedNoFutureChargeWordingIsShownAndNoChargeTimeIsInvented() throws {
        let upcoming = try row(timing: "after_session", payment: "due", endsInSeconds: 3600)
        let justEnded = try row(timing: "after_session", payment: "due", endsInSeconds: 0)
        let longEnded = try row(timing: "after_session", payment: "due", endsInSeconds: -86_400)
        #expect(BookingPayLine.text(upcoming, now: now) == "$90 · Card · charged after the lesson")
        #expect(BookingPayLine.kind(justEnded, now: now) == .unchanged && BookingPayLine.text(justEnded, now: now) == "$90 · Card")
        #expect(BookingPayLine.kind(longEnded, now: now) == .unchanged && BookingPayLine.text(longEnded, now: now) == "$90 · Card")
        let beforeItEnded = now.addingTimeInterval(-2 * 86_400)
        #expect(BookingPayLine.kind(longEnded, now: beforeItEnded) == .deferredCard)
        let exactlyAtEnd = now.addingTimeInterval(-86_400)
        #expect(BookingPayLine.kind(longEnded, now: exactlyAtEnd) == .unchanged)
    }

    @Test func paidByCardIsPlainAndDoesNotClaimTheMoneyIsSettledInFullOrGiveAnyTimeOrAmountDetail() throws {
        #expect(BookingPayLine.paidByCard == "Paid by card")
        let words = ["settled", "in full", "fully", "complete", "received", "refund"]
        #expect(words.allSatisfy { !BookingPayLine.paidByCard.lowercased().contains($0) })
        let paid = try row(timing: "after_session", payment: "paid", endsInSeconds: -86_400)
        #expect(BookingPayLine.text(paid, now: now) == "$90 · Paid by card")
        for payment in ["refunded", "disputed", "charging", "failed"] {
            let item = try row(timing: "after_session", payment: payment, endsInSeconds: -86_400)
            #expect(BookingPayLine.text(item, now: now) == "$90 · Card")
        }
    }

    @Test func aPlayerOnlyRowIsFalseEvenWhenTheCardIsPaidAndKeepsEveryServerCaption() throws {
        let paidByAnotherPayer = try row(timing: "at_booking", payment: "paid", flag: false)
        let deferredByAnotherPayer = try row(timing: "after_session", payment: "due", flag: false)
        #expect(paidByAnotherPayer.canShowPayerCardStatus == false && paidByAnotherPayer.booking.paymentStatus == "paid" && paidByAnotherPayer.booking.payMethod == "card")
        #expect(BookingPayLine.kind(paidByAnotherPayer, now: now) == .unchanged)
        #expect(BookingPayLine.text(paidByAnotherPayer, now: now) == "$90 · Card")
        #expect(BookingPayLine.text(deferredByAnotherPayer, now: now) == "$90 · Card")
    }

    @Test func aMissingFlagOnAnOlderResponseDecodesTheWholeRowAndKeepsTheServersCaption() throws {
        let older = try row(timing: "at_booking", payment: "paid", flag: nil)
        #expect(older.canShowPayerCardStatus == nil)
        #expect(older.booking.status == "confirmed" && older.priceText == "$90 · Card" && older.booking.priceCents == 9000)
        #expect(BookingPayLine.text(older, now: now) == "$90 · Card")
    }

    @Test func aMalformedFlagPreservesTheRowItsOtherFieldsAndTheListItBelongsTo() throws {
        let plain = try row(timing: "after_session", payment: "due", flag: true)
        for bad: Any in ["true", 1, NSNull(), ["a": 1], [true], 2.5] {
            let broken = try row(timing: "after_session", payment: "due", flag: bad)
            #expect(broken.canShowPayerCardStatus == nil, "\(bad)")
            #expect(broken.id == plain.id && broken.booking == plain.booking && broken.session == plain.session && broken.priceText == plain.priceText, "\(bad)")
            #expect(BookingPayLine.text(broken, now: now) == "$90 · Card", "\(bad)")
        }
        let base = try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.parent.json" })
        var rows = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: (try JSONSerialization.jsonObject(with: base.data) as? [String: Any] ?? [:])["data"] ?? [])) as? [[String: Any]] ?? []
        #expect(rows.count >= 3)
        rows[0]["canShowPayerCardStatus"] = "yes"
        rows[1]["canShowPayerCardStatus"] = true
        rows[2]["canShowPayerCardStatus"] = false
        let decoded = try VamoJSON.decoder().decode([MyBooking].self, from: JSONSerialization.data(withJSONObject: rows))
        #expect(decoded.count == rows.count)
        #expect(decoded[0].canShowPayerCardStatus == nil && decoded[1].canShowPayerCardStatus == true && decoded[2].canShowPayerCardStatus == false)
        #expect(decoded.map(\.id) == rows.compactMap { $0["id"] as? String })
    }

    @Test func theCaptionNeverSaysWhoPaidOrThatItIsSettledAndOnlyNamesTheCardState() throws {
        let deferred = try row(timing: "after_session", payment: "due")
        let paid = try row(timing: "at_booking", payment: "paid")
        let lines = [BookingPayLine.text(deferred, now: now), BookingPayLine.text(paid, now: now), BookingPayLine.deferredCard, BookingPayLine.paidByCard].compactMap { $0?.lowercased() }
        let forbidden = ["you paid", "i paid", "you've paid", "your card was", "settled", "in full", "fully", "received", "refund"]
        #expect(lines.count == 4 && lines.allSatisfy { line in forbidden.allSatisfy { !line.contains($0) } })
        #expect(BookingPayLine.text(paid, now: now) == "$90 · Paid by card" && BookingPayLine.text(deferred, now: now) == "$90 · Card · charged after the lesson")
    }
}
