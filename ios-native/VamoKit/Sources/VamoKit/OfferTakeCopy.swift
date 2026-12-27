import Foundation

public enum OfferTakeCopy: Sendable {
    public static let payAtCourt = "Pay at the court"
    public static let sentIt = "I’ve sent it"
    public static let expired = "This offer expired. Nothing was booked or charged."
    public static let raceNothing = "Nothing was given up."

    public static func payTotal(totalCents: Int) -> String {
        "Pay \(VamoFormat.money(totalCents))"
    }

    public static func chargedLater(cardTiming: String?, cancelState: String?) -> Bool {
        cardTiming == "after_session" || (cardTiming == "day_before" && cancelState != "too_late")
    }

    public static func card(totalCents: Int, cardTiming: String?, cancelState: String?) -> String {
        chargedLater(cardTiming: cardTiming, cancelState: cancelState) ? AcceptInviteCopy.bookTotal(totalCents: totalCents) : payTotal(totalCents: totalCents)
    }

    public static func takeBy(date: Date, timeZone: String) -> String {
        "Take it by \(heldUntil(date: date, timeZone: timeZone))"
    }

    public static func heldUntil(date: Date, timeZone: String) -> String {
        "\(VamoFormat.date(date, timeZone: timeZone)) at \(VamoFormat.hourTime(date, timeZone: timeZone))"
    }
}
