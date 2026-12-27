import Foundation

/// The second sentence of "Cancelled. …" on the booking page.
public enum BookingCancelOutcome {
    public static func line(late: Bool, coachFirst: String, booking: Booking, detail: BookingDetail) -> String? {
        if booking.paymentStatus == "credit" {
            if late {
                return detail.session.kind == "hitting" ? "The prepaid session was used. Nothing else is charged." : "The prepaid lesson was used. Nothing else is charged."
            }
            if let left = detail.prepaidLessonsLeft { return "1 prepaid lesson is back · \(left) left." }
            return "1 prepaid lesson is back."
        }
        if detail.paymentReview?.isPending == true && !late { return "If \(coachFirst) already has the payment, it comes back." }
        if let sent = detail.refundSent {
            return directOutcomeLine(verb: "sent", coach: coachFirst, cents: sent.amountCents, method: sent.method)
        }
        if let direct = detail.refundDirect {
            if late { return nil }
            return directOutcomeLine(verb: "sends", coach: coachFirst, cents: direct.amountCents, method: direct.method)
        }
        if booking.paymentStatus == "paid_external" { return "Nothing comes back." }
        if detail.paidCents == 0 {
            if detail.paymentReview?.isPending == true || late { return nil }
            if let claim = detail.claimState, claim.messageLabel == nil { return "If \(coachFirst) already has the payment, it comes back." }
            if booking.payMethod == "card" { return "Nothing was paid, and the card won’t be charged." }
            return "Nothing is owed."
        }
        let card = booking.payMethod == "card"
        let method = booking.payMethod.map { Labels.shared.payMethod($0) } ?? "cash"
        let feeLine = (detail.paidFeeCents ?? 0) > 0 ? " The \(VamoFormat.money(detail.paidFeeCents ?? 0)) card fee isn’t given back." : ""
        if !late {
            if detail.refundedCents == 0 { return "Nothing comes back.\(card ? feeLine : "")" }
            if card {
                if (detail.paidFeeCents ?? 0) > 0 && detail.refundedCents >= detail.paidCents {
                    return "\(VamoFormat.money(detail.refundedCents)) went back to your card (\(VamoFormat.money(detail.refundedCents - (detail.paidFeeCents ?? 0))) + \(VamoFormat.money(detail.paidFeeCents ?? 0)) card fee)."
                }
                return "\(VamoFormat.money(detail.refundedCents)) went back to your card."
            }
            return "\(coachFirst) sends \(VamoFormat.money(detail.refundedCents)) back by \(method)."
        }
        if detail.refundedCents == 0 { return "Nothing comes back.\(card ? feeLine : "")" }
        return card ? "\(VamoFormat.money(detail.refundedCents)) went back to your card.\(feeLine)" : "\(coachFirst) sends \(VamoFormat.money(detail.refundedCents)) back by \(method)."
    }

    private static func directOutcomeLine(verb: String, coach: String, cents: Int, method: PayMethod) -> String {
        if method == "cash" { return "\(coach) \(verb) \(VamoFormat.money(cents)) back in cash." }
        return "\(coach) \(verb) \(VamoFormat.money(cents)) back by \(Labels.shared.payMethod(method))."
    }
}
