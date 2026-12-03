import Foundation
import Testing
@testable import VamoKit

struct BookingPayLineTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func row(status: String = "confirmed", method: String? = "card", timing: String? = "after_session", payment: String = "due", price: Int = 9000, priceText: String? = "$90 · Card", endsInSeconds: Double = 3600) throws -> MyBooking {
        let base = try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.parent.json" })
        let rows = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: (try JSONSerialization.jsonObject(with: base.data) as? [String: Any] ?? [:])["data"] ?? [])) as? [[String: Any]] ?? []
        var first = try #require(rows.first)
        first["status"] = status
        first["payMethod"] = method ?? NSNull()
        first["cardTiming"] = timing ?? NSNull()
        first["paymentStatus"] = payment
        first["priceCents"] = price
        first["priceText"] = priceText ?? NSNull()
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
            #expect(BookingPayLine.kind(item, viewerPays: true, now: now) == .deferredCard)
            #expect(BookingPayLine.text(item, viewerPays: true, now: now) == "$90 · Card · charged after the lesson")
        }
        #expect(BookingPayLine.deferredCard == "Card · charged after the lesson")
    }

    @Test func aCardBookingThatIsAuthoritativelyPaidShowsPaidByCardOnlyThen() throws {
        for timing in ["at_booking", "after_session", nil] as [String?] {
            let item = try row(timing: timing, payment: "paid")
            #expect(BookingPayLine.kind(item, viewerPays: true, now: now) == .paidByCard)
            #expect(BookingPayLine.text(item, viewerPays: true, now: now) == "$90 · Paid by card")
        }
        let attended = try row(status: "attended", timing: "after_session", payment: "paid")
        #expect(BookingPayLine.text(attended, viewerPays: true, now: now) == "$90 · Paid by card")
        #expect(BookingPayLine.paidByCard == "Paid by card")
    }

    @Test func heldChargingFailedRefundedDisputedAndOtherStatesKeepTheServersLineUnchanged() throws {
        for payment in ["charging", "failed", "refunded", "disputed", "waived", "credit", "paid_external", "mystery", ""] {
            let item = try row(timing: "after_session", payment: payment)
            #expect(BookingPayLine.kind(item, viewerPays: true, now: now) == .unchanged && BookingPayLine.text(item, viewerPays: true, now: now) == "$90 · Card", "\(payment)")
        }
        for status in ["held", "invited", "requested", "waitlisted", "offered", "cancelled", "late_cancelled", "no_show", "declined", "mystery"] {
            let deferred = try row(status: status, timing: "after_session", payment: "due")
            let paid = try row(status: status, timing: "at_booking", payment: "paid")
            #expect(BookingPayLine.kind(deferred, viewerPays: true, now: now) == .unchanged && BookingPayLine.kind(paid, viewerPays: true, now: now) == .unchanged, "\(status)")
            #expect(BookingPayLine.text(deferred, viewerPays: true, now: now) == "$90 · Card")
        }
    }

    @Test func nothingIsInferredFromConfirmedAlonePriceZeroNullOrAnotherTiming() throws {
        let atBookingDue = try row(timing: "at_booking", payment: "due")
        let dayBefore = try row(timing: "day_before", payment: "due")
        let noTiming = try row(timing: nil, payment: "due")
        let zero = try row(timing: "after_session", payment: "due", price: 0)
        let nullText = try row(timing: "after_session", payment: "due", priceText: nil)
        for item in [atBookingDue, dayBefore, noTiming, zero] {
            #expect(BookingPayLine.kind(item, viewerPays: true, now: now) == .unchanged)
        }
        #expect(BookingPayLine.text(atBookingDue, viewerPays: true, now: now) == "$90 · Card" && BookingPayLine.text(dayBefore, viewerPays: true, now: now) == "$90 · Card" && BookingPayLine.text(noTiming, viewerPays: true, now: now) == "$90 · Card")
        #expect(BookingPayLine.text(nullText, viewerPays: true, now: now) == nil && BookingPayLine.kind(nullText, viewerPays: true, now: now) == .unchanged)
    }

    @Test func otherMethodsAndTheServersOwnShownMethodAreNeverRelabelled() throws {
        for method in ["venmo", "zelle", "cash"] {
            let item = try row(method: method, timing: "after_session", payment: "paid", priceText: "$90 · \(method.capitalized)")
            #expect(BookingPayLine.kind(item, viewerPays: true, now: now) == .unchanged && BookingPayLine.text(item, viewerPays: true, now: now) == "$90 · \(method.capitalized)")
        }
        let sentByVenmo = try row(method: "card", timing: "after_session", payment: "due", priceText: "$90 · Venmo")
        #expect(BookingPayLine.kind(sentByVenmo, viewerPays: true, now: now) == .unchanged && BookingPayLine.text(sentByVenmo, viewerPays: true, now: now) == "$90 · Venmo")
        let noMethod = try row(method: nil, timing: "after_session", payment: "due", priceText: nil)
        #expect(BookingPayLine.kind(noMethod, viewerPays: true, now: now) == .unchanged)
        let package = try row(method: "card", timing: "after_session", payment: "credit", priceText: "$90 · Package")
        #expect(BookingPayLine.kind(package, viewerPays: true, now: now) == .unchanged && BookingPayLine.text(package, viewerPays: true, now: now) == "$90 · Package")
    }

    @Test func theAmountPrefixComesFromTheServersOwnLineAndOnlyTheMethodSegmentChanges() throws {
        let item = try row(timing: "after_session", payment: "due", price: 3550, priceText: "$35.50 · Card")
        #expect(BookingPayLine.text(item, viewerPays: true, now: now) == "$35.50 · Card · charged after the lesson")
        let paid = try row(timing: "at_booking", payment: "paid", price: 3550, priceText: "$35.50 · Card")
        #expect(BookingPayLine.text(paid, viewerPays: true, now: now) == "$35.50 · Paid by card")
    }

    @Test func recordedFixtureRowsMapByTheirOwnFieldsAndNoRowGainsAnActionOrChangesItsStatusOrDate() throws {
        for role in ["parent", "player", "coach", "hitter"] {
            let fixture = try #require(FixtureTests.fixtures.first { $0.file == "bookings.mine.\(role).json" })
            let rows = try FixtureTests.decode(fixture.data, as: [MyBooking].self)
            for item in rows {
                let text = BookingPayLine.text(item, viewerPays: true, now: now)
                #expect(text == nil || !text!.isEmpty)
                switch BookingPayLine.kind(item, viewerPays: true, now: now) {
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
        #expect(BookingPayLine.text(cardPaid, viewerPays: true, now: now) == "$90 · Paid by card")
        let others = parent.filter { $0.booking.payMethod != "card" }
        #expect(!others.isEmpty && others.allSatisfy { BookingPayLine.text($0, viewerPays: true, now: now) == $0.priceText })
    }

    @Test func withoutAViewerAuthoritativePayerFlagTheServersCaptionIsNeverChanged() throws {
        let deferred = try row(timing: "after_session", payment: "due")
        let paid = try row(timing: "at_booking", payment: "paid")
        for flag in [nil, false] as [Bool?] {
            for item in [deferred, paid] {
                #expect(BookingPayLine.kind(item, viewerPays: flag, now: now) == .unchanged)
                #expect(BookingPayLine.text(item, viewerPays: flag, now: now) == "$90 · Card")
            }
        }
        #expect(BookingPayLine.text(deferred, viewerPays: true, now: now) == "$90 · Card · charged after the lesson")
        #expect(BookingPayLine.text(paid, viewerPays: true, now: now) == "$90 · Paid by card")
    }

    @Test func aPlayerOnlyRowBookedOrPaidBySomeoneElseKeepsItsCaptionWhateverItsFieldsSay() throws {
        let someoneElsePaid = try row(timing: "at_booking", payment: "paid")
        let someoneElseDeferred = try row(timing: "after_session", payment: "due")
        for item in [someoneElsePaid, someoneElseDeferred] {
            #expect(BookingPayLine.text(item, viewerPays: false, now: now) == "$90 · Card")
            #expect(BookingPayLine.text(item, viewerPays: nil, now: now) == "$90 · Card")
        }
    }

    @Test func localizedOrNonMatchingServerTextIsNeverRewritten() throws {
        for text in ["$90 · Tarjeta", "$90 · card", "$90 · Card ", "$90", "Card", "$90 · Credit card", "$90 · Card · extra", ""] {
            let item = try row(timing: "after_session", payment: "due", priceText: text)
            #expect(BookingPayLine.kind(item, viewerPays: true, now: now) == .unchanged, "\(text)")
            #expect(BookingPayLine.text(item, viewerPays: true, now: now) == text, "\(text)")
            let paid = try row(timing: "at_booking", payment: "paid", priceText: text)
            #expect(BookingPayLine.text(paid, viewerPays: true, now: now) == text, "\(text)")
        }
    }

    @Test func onceTheLessonHasEndedNoFutureChargeWordingIsShownAndNoChargeTimeIsInvented() throws {
        let upcoming = try row(timing: "after_session", payment: "due", endsInSeconds: 3600)
        let justEnded = try row(timing: "after_session", payment: "due", endsInSeconds: 0)
        let longEnded = try row(timing: "after_session", payment: "due", endsInSeconds: -86_400)
        #expect(BookingPayLine.text(upcoming, viewerPays: true, now: now) == "$90 · Card · charged after the lesson")
        #expect(BookingPayLine.kind(justEnded, viewerPays: true, now: now) == .unchanged && BookingPayLine.text(justEnded, viewerPays: true, now: now) == "$90 · Card")
        #expect(BookingPayLine.kind(longEnded, viewerPays: true, now: now) == .unchanged && BookingPayLine.text(longEnded, viewerPays: true, now: now) == "$90 · Card")
        let beforeItEnded = now.addingTimeInterval(-2 * 86_400)
        #expect(BookingPayLine.kind(longEnded, viewerPays: true, now: beforeItEnded) == .deferredCard)
        let exactlyAtEnd = now.addingTimeInterval(-86_400)
        #expect(BookingPayLine.kind(longEnded, viewerPays: true, now: exactlyAtEnd) == .unchanged)
    }

    @Test func paidByCardIsPlainAndDoesNotClaimTheMoneyIsSettledInFullOrGiveAnyTimeOrAmountDetail() throws {
        #expect(BookingPayLine.paidByCard == "Paid by card")
        let words = ["settled", "in full", "fully", "complete", "received", "refund"]
        #expect(words.allSatisfy { !BookingPayLine.paidByCard.lowercased().contains($0) })
        let paid = try row(timing: "after_session", payment: "paid", endsInSeconds: -86_400)
        #expect(BookingPayLine.text(paid, viewerPays: true, now: now) == "$90 · Paid by card")
        for payment in ["refunded", "disputed", "charging", "failed"] {
            let item = try row(timing: "after_session", payment: payment, endsInSeconds: -86_400)
            #expect(BookingPayLine.text(item, viewerPays: true, now: now) == "$90 · Card")
        }
    }
}
