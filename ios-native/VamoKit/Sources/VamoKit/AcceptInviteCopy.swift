import Foundation

public enum AcceptInviteCopy: Sendable {
    public static let book = "Book"
    public static let payAtCourt = "Pay at the court"
    public static let sentIt = "I’ve sent it"
    public static let booking = "Booking…"
    public static let close = "Close"
    public static let inviteEnded = "The invite ended. Nothing was booked or charged."
    public static let howToPay = "How to pay"

    public static func title(kind: String, sessionTitle: String, coach: String) -> String {
        if kind == "group" || kind == "camp" || kind == "tournament" { return sessionTitle }
        if kind == "hitting" { return "Paid hitting with \(coach)" }
        return "Private lesson with \(coach)"
    }

    public static func bookTotal(totalCents: Int) -> String {
        "Book · \(VamoFormat.money(totalCents))"
    }

    public static func prepaidLeft(count: Int) -> String {
        "Use a prepaid lesson (\(count) left)"
    }

    public static func noLogin(kid: String) -> String {
        "\(kid) has no login. Only you can change or cancel this booking."
    }

    public static func answerByLine(date: Date, timeZone: String, now: Date = Date()) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone.current
        if calendar.isDate(date, inSameDayAs: now) {
            return "Answer by today, \(VamoFormat.hourTime(date, timeZone: timeZone))"
        }
        if calendar.isDate(date, inSameDayAs: calendar.date(byAdding: .day, value: 1, to: now) ?? now) {
            return "Answer by tomorrow, \(VamoFormat.hourTime(date, timeZone: timeZone))"
        }
        return "Answer by \(VamoFormat.date(date, timeZone: timeZone)) at \(VamoFormat.hourTime(date, timeZone: timeZone))"
    }

    public static func whenLine(start: Date, end: Date, timeZone: String) -> String {
        "\(VamoFormat.date(start, timeZone: timeZone)) · \(VamoFormat.hourRange(start: start, end: end, timeZone: timeZone))"
    }

    public static func venmoExplainer(amountCents: Int, coach: String) -> String {
        "Opens Venmo with \(VamoFormat.money(amountCents)) to \(coach) filled in. Come back and tap I’ve sent it."
    }

    public static func zelleExplainer(amountCents: Int, contact: String) -> String {
        "Send \(VamoFormat.money(amountCents)) by Zelle in your bank app to \(contact). Then tap I’ve sent it."
    }
}
