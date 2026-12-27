import Foundation

public enum JoinQuoteLogic {
    public static func justLine(startsAt: Date, endsAt: Date, timeZone: String) -> String {
        "Just \(VamoFormat.date(startsAt, timeZone: timeZone)) · \(WaitPlaceLogic.range(start: startsAt, end: endsAt, timeZone: timeZone))."
    }

    public static func cancelSentence(_ quote: JoinQuote, timeZone: String) -> String {
        let late = VamoFormat.money(quote.lateCancelCents)
        switch quote.cancelState {
        case "too_late":
            let hours = quote.cancelWindowHours ?? 24
            let span = hours == 1 ? "1 hour" : "\(hours) hours"
            return "It starts in less than \(span), so cancelling then costs \(late)."
        case "no_fee": return "Cancelling is free until it starts."
        default:
            if let free = quote.freeCancelUntil {
                return "Cancelling is free until \(WaitPlaceLogic.heldUntil(free, timeZone: timeZone)). After that it costs \(late)."
            } else {
                return "Cancelling is free until it starts."
            }
        }
    }

    public static func termsParagraph(_ quote: JoinQuote, coachFirst: String, timeZone: String) -> String {
        let head = quote.levelNote ?? ""
        return "\(head) Nothing is charged until you’re in. \(cancelSentence(quote, timeZone: timeZone))"
    }

    public static func spotsLine(spotsLeft: Int?, capacity: Int) -> String? {
        guard let free = spotsLeft else { return nil }
        if free > 0 { return "\(free) of \(capacity) spots left." }
        return "Full · \(capacity) of \(capacity) booked."
    }

    public static func news(old: JoinQuote, new: JoinQuote, reason: String?, coachFirst: String, timeZone: String) -> String {
        var lines: [String] = []
        func price() { lines.append("It now costs \(VamoFormat.money(new.priceCents)), not \(VamoFormat.money(old.priceCents)).") }
        func time() {
            let sameDay = VamoFormat.date(old.startsAt, timeZone: timeZone) == VamoFormat.date(new.startsAt, timeZone: timeZone)
            if sameDay {
                lines.append("It is now \(WaitPlaceLogic.range(start: new.startsAt, end: new.endsAt, timeZone: timeZone)).")
            } else {
                lines.append("It moved to \(VamoFormat.date(new.startsAt, timeZone: timeZone)) · \(WaitPlaceLogic.range(start: new.startsAt, end: new.endsAt, timeZone: timeZone)).")
            }
        }
        func place() {
            if let at = new.place { lines.append("It is now at \(at).") }
        }
        func terms() {
            var parts: [String] = []
            if old.cancelWindowHours != new.cancelWindowHours, let was = old.cancelWindowHours, let isNow = new.cancelWindowHours {
                parts.append("\(coachFirst) changed the cancellation terms: free cancelling now ends \(isNow) hours before, not \(was).")
            }
            if old.lateCancelCents != new.lateCancelCents {
                let head = (old.cancelWindowHours != new.cancelWindowHours) ? "The" : "\(coachFirst) changed the cancellation terms: the"
                parts.append("\(head) late fee is now \(lateShare(cents: new.lateCancelCents, priceCents: new.priceCents)), not \(lateShare(cents: old.lateCancelCents, priceCents: old.priceCents)).")
            }
            if parts.isEmpty {
                parts.append("It’s too late to cancel for free now.")
            }
            lines.append(contentsOf: parts)
        }
        switch reason {
        case "price_changed": price()
        case "time_changed": time()
        case "place_changed": place()
        case "terms_changed": terms()
        default:
            if old.freeCancelUntil != new.freeCancelUntil || old.lateCancelCents != new.lateCancelCents || old.cancelState != new.cancelState || old.cancelWindowHours != new.cancelWindowHours { terms() }
            if old.startsAt != new.startsAt || old.endsAt != new.endsAt { time() }
            if old.place != new.place { place() }
            if old.priceCents != new.priceCents { price() }
        }
        return lines.joined(separator: " ")
    }

    public static func lateShare(cents: Int, priceCents: Int) -> String {
        if cents <= 0 { return "nothing" }
        if cents == priceCents { return "\(VamoFormat.money(cents)) (the full price)" }
        if cents * 2 == priceCents { return "\(VamoFormat.money(cents)) (half)" }
        return VamoFormat.money(cents)
    }

    public static let whatChanged = "What changed"
    public static let notSent = "Nothing was sent. Check what changed, then ask."
    public static let askAgain = "You asked before that, so ask again."

    public static func sentToast(coachFirst: String) -> String {
        "Sent. \(coachFirst) answers first. Nothing is charged until you’re in."
    }

    public static func askedLine(coachFirst: String) -> String {
        "Asked · waiting for \(coachFirst)"
    }

    public static let bookedLine = "Already booked for this date."
}

public protocol AskJoinTransport: Sendable {
    func quote(_ input: JoinQuoteInput) async throws(APIError) -> JoinQuote
    func ask(_ input: CreateBookingInput) async throws(APIError) -> BookingCreated
}

public struct LiveAskJoinTransport: AskJoinTransport {
    public let api: APIClient
    public init(api: APIClient) { self.api = api }
    public func quote(_ input: JoinQuoteInput) async throws(APIError) -> JoinQuote { try await api.run(.getJoinQuote, input) }
    public func ask(_ input: CreateBookingInput) async throws(APIError) -> BookingCreated { try await api.run(.createBooking, input) }
}
