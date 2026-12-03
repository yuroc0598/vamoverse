import Foundation
import Testing
@testable import VamoKit

struct BookingPayLineTests {
    private func row(status: String = "confirmed", method: String? = "card", timing: String? = "after_session", payment: String = "due", price: Int = 9000, priceText: String? = "$90 · Card") throws -> MyBooking {
        let base = try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.parent.json" })
        let rows = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: (try JSONSerialization.jsonObject(with: base.data) as? [String: Any] ?? [:])["data"] ?? [])) as? [[String: Any]] ?? []
        var first = try #require(rows.first)
        first["status"] = status
        first["payMethod"] = method ?? NSNull()
        first["cardTiming"] = timing ?? NSNull()
        first["paymentStatus"] = payment
        first["priceCents"] = price
        first["priceText"] = priceText ?? NSNull()
        let data = try JSONSerialization.data(withJSONObject: first)
        return try VamoJSON.decoder().decode(MyBooking.self, from: data)
    }

    @Test func aCardBookingThatIsAuthoritativelyDeferredShowsCardChargedAfterTheLesson() throws {
        for payment in ["due", "none"] {
            let item = try row(timing: "after_session", payment: payment)
            #expect(BookingPayLine.kind(item) == .deferredCard)
            #expect(BookingPayLine.text(item) == "$90 · Card · charged after the lesson")
        }
        #expect(BookingPayLine.deferredCard == "Card · charged after the lesson")
    }

    @Test func aCardBookingThatIsAuthoritativelyPaidShowsPaidByCardOnlyThen() throws {
        for timing in ["at_booking", "after_session", nil] as [String?] {
            let item = try row(timing: timing, payment: "paid")
            #expect(BookingPayLine.kind(item) == .paidByCard)
            #expect(BookingPayLine.text(item) == "$90 · Paid by card")
        }
        let attended = try row(status: "attended", timing: "after_session", payment: "paid")
        #expect(BookingPayLine.text(attended) == "$90 · Paid by card")
        #expect(BookingPayLine.paidByCard == "Paid by card")
    }

    @Test func heldChargingFailedRefundedDisputedAndOtherStatesKeepTheServersLineUnchanged() throws {
        for payment in ["charging", "failed", "refunded", "disputed", "waived", "credit", "paid_external", "mystery", ""] {
            let item = try row(timing: "after_session", payment: payment)
            #expect(BookingPayLine.kind(item) == .unchanged && BookingPayLine.text(item) == "$90 · Card", "\(payment)")
        }
        for status in ["held", "invited", "requested", "waitlisted", "offered", "cancelled", "late_cancelled", "no_show", "declined", "mystery"] {
            let deferred = try row(status: status, timing: "after_session", payment: "due")
            let paid = try row(status: status, timing: "at_booking", payment: "paid")
            #expect(BookingPayLine.kind(deferred) == .unchanged && BookingPayLine.kind(paid) == .unchanged, "\(status)")
            #expect(BookingPayLine.text(deferred) == "$90 · Card")
        }
    }

    @Test func nothingIsInferredFromConfirmedAlonePriceZeroNullOrAnotherTiming() throws {
        let atBookingDue = try row(timing: "at_booking", payment: "due")
        let dayBefore = try row(timing: "day_before", payment: "due")
        let noTiming = try row(timing: nil, payment: "due")
        let zero = try row(timing: "after_session", payment: "due", price: 0)
        let nullText = try row(timing: "after_session", payment: "due", priceText: nil)
        for item in [atBookingDue, dayBefore, noTiming, zero] {
            #expect(BookingPayLine.kind(item) == .unchanged)
        }
        #expect(BookingPayLine.text(atBookingDue) == "$90 · Card" && BookingPayLine.text(dayBefore) == "$90 · Card" && BookingPayLine.text(noTiming) == "$90 · Card")
        #expect(BookingPayLine.text(nullText) == nil && BookingPayLine.kind(nullText) == .unchanged)
    }

    @Test func otherMethodsAndTheServersOwnShownMethodAreNeverRelabelled() throws {
        for method in ["venmo", "zelle", "cash"] {
            let item = try row(method: method, timing: "after_session", payment: "paid", priceText: "$90 · \(method.capitalized)")
            #expect(BookingPayLine.kind(item) == .unchanged && BookingPayLine.text(item) == "$90 · \(method.capitalized)")
        }
        let sentByVenmo = try row(method: "card", timing: "after_session", payment: "due", priceText: "$90 · Venmo")
        #expect(BookingPayLine.kind(sentByVenmo) == .unchanged && BookingPayLine.text(sentByVenmo) == "$90 · Venmo")
        let noMethod = try row(method: nil, timing: "after_session", payment: "due", priceText: nil)
        #expect(BookingPayLine.kind(noMethod) == .unchanged)
        let package = try row(method: "card", timing: "after_session", payment: "credit", priceText: "$90 · Package")
        #expect(BookingPayLine.kind(package) == .unchanged && BookingPayLine.text(package) == "$90 · Package")
    }

    @Test func theAmountPrefixComesFromTheServersOwnLineAndOnlyTheMethodSegmentChanges() throws {
        let item = try row(timing: "after_session", payment: "due", price: 3550, priceText: "$35.50 · Card")
        #expect(BookingPayLine.text(item) == "$35.50 · Card · charged after the lesson")
        let paid = try row(timing: "at_booking", payment: "paid", price: 3550, priceText: "$35.50 · Card")
        #expect(BookingPayLine.text(paid) == "$35.50 · Paid by card")
    }

    @Test func recordedFixtureRowsMapByTheirOwnFieldsAndNoRowGainsAnActionOrChangesItsStatusOrDate() throws {
        for role in ["parent", "player", "coach", "hitter"] {
            let fixture = try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.\(role).json" })
            let rows = try FixtureTests.decode(fixture.data, as: [MyBooking].self)
            for item in rows {
                let text = BookingPayLine.text(item)
                #expect(text == nil || !text!.isEmpty)
                switch BookingPayLine.kind(item) {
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
        let cardPaid = try #require(parent.first { $0.booking.payMethod == "card" })
        #expect(BookingPayLine.text(cardPaid) == "$90 · Paid by card")
        let others = parent.filter { $0.booking.payMethod != "card" }
        #expect(!others.isEmpty && others.allSatisfy { BookingPayLine.text($0) == $0.priceText })
    }
}
