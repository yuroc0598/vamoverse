import Foundation

public enum BookingInviteLines: Sendable {
    public static func kindNoun(_ kind: String) -> String {
        switch kind {
        case "group", "semi_private": return "group lesson"
        case "hitting": return "hitting session"
        case "camp": return "camp"
        case "tournament": return "tournament"
        default: return "private lesson"
        }
    }

    public static func inviteLine(coach: String, who: String, kind: String, priceCents: Int) -> String {
        let first = coach.split(separator: " ").first.map(String.init) ?? coach
        return "\(first) invited \(who) to this \(kindNoun(kind)) · \(VamoFormat.money(priceCents))."
    }

    public static func cancelSpan(hours: Int) -> String {
        if hours >= 48 && hours % 24 == 0 { return "\(hours / 24) days" }
        return "\(hours) hours"
    }

    public static func freeLine(quote: JoinQuote, series: Bool, timeZone: String, now: Date = Business.now()) -> String? {
        if quote.cancelState == "too_late" {
            let span = cancelSpan(hours: quote.cancelWindowHours ?? 24)
            if series {
                return "The first lesson is less than \(span) away, so it can't be cancelled for free. The others are free to cancel until \(span) before."
            }
            return "It's less than \(span) away, so it can't be cancelled for free."
        }
        if let free = quote.freeCancelUntil {
            return "Free to cancel until \(FamilyAskCopy.ruleDayUntil(free, timeZone: timeZone, now: now))."
        }
        if quote.cancelState == "no_fee" { return "Free to cancel." }
        return nil
    }

    public static func answerLine(date: Date, timeZone: String, now: Date = Date()) -> String {
        "\(AcceptInviteCopy.answerByLine(date: date, timeZone: timeZone, now: now))."
    }
}
