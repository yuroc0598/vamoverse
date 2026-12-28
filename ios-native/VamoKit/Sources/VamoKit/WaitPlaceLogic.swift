import Foundation

public protocol WaitPlaceTransport: Sendable {
    func leave(_ input: LeaveWaitlistInput) async throws(APIError) -> WaitPlace
    func take(_ input: TakeOfferInput) async throws(APIError) -> TakeOfferResult
    func giveUp(_ input: DeclineOfferInput) async throws(APIError) -> WaitPlace
}

public struct LiveWaitPlaceTransport: WaitPlaceTransport {
    public let api: APIClient
    public init(api: APIClient) { self.api = api }
    public func leave(_ input: LeaveWaitlistInput) async throws(APIError) -> WaitPlace { try await api.run(.leaveWaitlist, input) }
    public func take(_ input: TakeOfferInput) async throws(APIError) -> TakeOfferResult { try await api.run(.takeOffer, input) }
    public func giveUp(_ input: DeclineOfferInput) async throws(APIError) -> WaitPlace { try await api.run(.declineOffer, input) }
}

public enum WaitPlaceLogic {
    public static func heldUntil(_ date: Date, timeZone: String) -> String {
        let time = VamoFormat.time(date, timeZone: timeZone).replacingOccurrences(of: ":00", with: "")
        return "\(VamoFormat.date(date, timeZone: timeZone)) at \(time)"
    }

    public static func range(start: Date, end: Date, timeZone: String) -> String {
        let trim = { (text: String) in text.replacingOccurrences(of: ":00", with: "") }
        let first = trim(VamoFormat.time(start, timeZone: timeZone))
        let last = trim(VamoFormat.time(end, timeZone: timeZone))
        guard (first.hasSuffix(" AM") || first.hasSuffix(" PM")) && first.suffix(2) == last.suffix(2) else {
            return "\(first)–\(last)"
        }
        return "\(first.dropLast(3))–\(last)"
    }

    public static func spanLine(_ place: WaitPlace, timeZone: String) -> String {
        "\(place.title) · \(VamoFormat.date(place.startsAt, timeZone: timeZone)) · \(range(start: place.startsAt, end: place.endsAt, timeZone: timeZone))"
    }

    public static func waitingLine(_ place: WaitPlace, isSelf: Bool) -> String {
        guard let position = place.position else {
            return isSelf ? "You’re on the waitlist." : "\(place.player.name) is on the waitlist."
        }
        return isSelf ? "You’re #\(position) on the waitlist." : "\(place.player.name) is #\(position) on the waitlist."
    }

    public static func offeredBanner(_ place: WaitPlace, timeZone: String, isSelf: Bool) -> String? {
        guard let ends = place.offerExpiresAt else { return nil }
        let who = isSelf ? "you" : place.player.name
        return "A spot opened for \(who). It’s held until \(heldUntil(ends, timeZone: timeZone))."
    }

    public static func openedLine(until: Date, timeZone: String) -> String {
        "A spot opened · held until \(heldUntil(until, timeZone: timeZone))"
    }

    public static func takeLabel(priceCents: Int) -> String {
        "Take the spot · \(VamoFormat.money(priceCents))"
    }

    public static func takeByLine(_ ends: Date, timeZone: String) -> String {
        "Take it by \(heldUntil(ends, timeZone: timeZone))"
    }

    public static let leaveTitle = "Leave the waitlist?"
    public static let leaveAction = "Leave waitlist"
    public static let backAction = "Back"

    public static func leaveBody(_ place: WaitPlace, isSelf: Bool) -> String {
        guard let position = place.position else {
            return isSelf ? "You lose your place in line." : "\(place.player.name) loses the place in line."
        }
        return isSelf ? "You lose your place in line (#\(position))." : "\(place.player.name) loses the place in line (#\(position))."
    }

    public static func positionMovedNotice(position: Int?) -> String {
        if let position { return "You’re #\(position) in line now. Nothing was given up." }
        return "Your place in line changed. Nothing was given up."
    }

    public static let giveUpTitle = "Give up this spot?"
    public static let giveUpAction = "Give up the spot"

    public static func giveUpBody(isSelf: Bool, name: String) -> String {
        isSelf ? "The spot goes to the next person, and you leave the waitlist." : "The spot goes to the next person, and \(name) leaves the waitlist."
    }

    public static func endLine(endReason: String?, coachFirst: String, subject: String) -> String {
        switch endReason {
        case "left": "You left the waitlist · no booking made."
        case "removed": "\(coachFirst) took \(subject) off the waitlist. Nothing was charged."
        case "started": "The class has started, so the waitlist is closed. Nothing was charged."
        case "cancelled": "This class was cancelled. Nothing was booked or charged."
        default: "This offer expired. Nothing was booked or charged."
        }
    }
}
