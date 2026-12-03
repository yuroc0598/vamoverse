import Foundation

public enum BookingPayLine {
    public static let deferredCard = "Card · charged after the lesson"
    public static let paidByCard = "Paid by card"

    private static let cardSuffix = " · Card"

    public enum Kind: Sendable, Equatable {
        case deferredCard
        case paidByCard
        case unchanged
    }

    public static func kind(_ item: MyBooking, viewerPays: Bool?, now: Date) -> Kind {
        guard viewerPays == true else { return .unchanged }
        let booking = item.booking
        guard booking.payMethod == "card", let text = item.priceText, text.hasSuffix(cardSuffix), booking.priceCents > 0 else { return .unchanged }
        switch (booking.paymentStatus, booking.cardTiming, booking.status) {
        case ("paid", _, "confirmed"), ("paid", _, "attended"):
            return .paidByCard
        case ("none", "after_session", "confirmed"), ("due", "after_session", "confirmed"):
            return now < item.session.endsAt ? .deferredCard : .unchanged
        default:
            return .unchanged
        }
    }

    public static func text(_ item: MyBooking, viewerPays: Bool?, now: Date) -> String? {
        guard let original = item.priceText else { return nil }
        let amount = String(original.dropLast(cardSuffix.count))
        switch kind(item, viewerPays: viewerPays, now: now) {
        case .deferredCard: return "\(amount) · \(deferredCard)"
        case .paidByCard: return "\(amount) · \(paidByCard)"
        case .unchanged: return original
        }
    }
}
