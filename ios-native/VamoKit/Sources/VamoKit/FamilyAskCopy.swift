import Foundation

public enum FamilyAskCopy: Sendable {
    public static let reschedule = "Reschedule"
    public static let sameTimePlace = "Same time, another place"
    public static let back = "Back"
    public static let close = "Close"
    public static let changeRequest = "Change request"
    public static let sendNewRequest = "Send new request"
    public static let keepTime = "Keep current time"
    public static let keepPlace = "Keep current place"
    public static let chooseReason = "Choose a reason first."
    public static let changedNotice = "The request changed. Check it again."

    public static func removeMessage(first: String, openRequests: [FamilyOpenRequest]?) -> String {
        var text = "\(first) is deleted from your account. Coaches keep their record of past lessons."
        let requests = openRequests ?? []
        if requests.count == 1 { text += " The open request to \(requests[0].coachName) ends, too." }
        else if requests.count > 1 { text += " \(requests.count) open requests end, too." }
        return text
    }

    public static func nameTaken(_ name: String, by siblings: [String]) -> String? {
        let first = firstWord(name)
        guard !first.isEmpty, siblings.contains(where: { firstWord($0).lowercased() == first.lowercased() }) else { return nil }
        return "You already have a child called \(first). Use a nickname."
    }

    private static func firstWord(_ name: String) -> String {
        name.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
    }

    public static func rescheduleLead(coach: String) -> String {
        "Pick one of \(coach)’s open times, or keep the time and ask for another place. \(coach) has to accept first."
    }

    public static func askSheetTitle(coach: String, placeOnly: Bool, hitting: Bool) -> String {
        let noun = hitting ? "session" : "lesson"
        if placeOnly { return "Ask \(coach) to change the place of this \(noun)" }
        return "Ask \(coach) to move this \(noun)"
    }

    public static func askTermsLine(coach: String, freeCancelUntil: Date?, timeZone: String, chargeCents: Int?, chargedAtOnce: Bool, now: Date = Business.now()) -> String {
        let until: String
        if let freeCancelUntil {
            until = ruleDayUntil(freeCancelUntil, timeZone: timeZone, now: now)
        } else {
            until = ""
        }
        if chargedAtOnce {
            if let chargeCents {
                return "If \(coach) accepts: too late to cancel for free. \(VamoFormat.money(chargeCents)) is charged to your card right away."
            }
            return "If \(coach) accepts: too late to cancel for free."
        }
        if let chargeCents {
            return "If \(coach) accepts: free to cancel until \(until). \(VamoFormat.money(chargeCents)) is charged to your card then."
        }
        return "If \(coach) accepts: free to cancel until \(until)."
    }

    public static func askCurrentCounts(placeOnly: Bool) -> String {
        if placeOnly { return "Until then the current place counts." }
        return "Until then the current time counts. Both times stay on the calendar as waiting."
    }

    public static func askSentLine(coach: String) -> String {
        "Sent. Waiting for \(coach)."
    }

    public static func ownWaitingHeading(coach: String) -> String {
        "Waiting for \(coach)"
    }

    public static func ownDeclineLine(coach: String, noun: String, oldAt: String, ifDeclined: String?) -> String {
        if ifDeclined == "cancel" { return "If \(coach) declines, the \(noun) is cancelled. You won’t be charged. Anything already paid is refunded." }
        return "If \(coach) declines, the \(noun) stays at \(oldAt)."
    }

    public static func deadlineLine(card: MoveCard) -> String {
        let timeZone = card.dates.first?.timezone ?? "America/Los_Angeles"
        let by = atText(card.answerBy, timeZone: timeZone)
        return "No answer by \(by)? The \(noun(card.dates.first)) stays at its current time."
    }

    public static func changeBanner(askedFor: String) -> String {
        "You asked for \(askedFor). A new request replaces it."
    }

    public static func keptOwnLine(oldAt: String, coach: String) -> String {
        "Kept \(oldAt). \(coach) is told."
    }

    public static func keepLabel(card: MoveCard) -> String {
        guard card.dates.count == 1, let first = card.dates.first else { return keepTime }
        if !first.changes.contains("time") && first.changes.contains("place") { return keepPlace }
        return keepTime
    }

    public static func askedFor(date: MoveDate) -> String {
        if !date.changes.contains("time") && date.changes.contains("place") { return date.new.place ?? "" }
        return spanText(start: date.new.startsAt, end: date.new.endsAt, timeZone: date.timezone)
    }

    public static func keepNoun(hitting: Bool) -> String {
        hitting ? "session" : "lesson"
    }

    public static func noun(_ date: MoveDate?) -> String {
        date?.kind == "hitting" ? "session" : "lesson"
    }

    public static func atText(_ date: Date, timeZone: String) -> String {
        "\(VamoFormat.date(date, timeZone: timeZone)) at \(VamoFormat.hourTime(date, timeZone: timeZone))"
    }

    public static func shortText(_ date: Date, timeZone: String) -> String {
        "\(weekday(date, timeZone: timeZone)) \(VamoFormat.hourTime(date, timeZone: timeZone))"
    }

    public static func spanText(start: Date, end: Date, timeZone: String) -> String {
        let head = VamoFormat.date(start, timeZone: timeZone)
        return "\(head) · \(VamoFormat.hourRange(start: start, end: end, timeZone: timeZone))"
    }

    public static func ruleDayUntil(_ date: Date, timeZone: String, now: Date = Business.now()) -> String {
        let day = VamoFormat.dayString(date, timeZone: timeZone)
        let today = VamoFormat.dayString(now, timeZone: timeZone)
        if day == today {
            return "today \(VamoFormat.hourTime(date, timeZone: timeZone))"
        }
        let diff = dayDiff(from: today, to: day)
        if diff >= 1 && diff <= 6 {
            return shortText(date, timeZone: timeZone)
        }
        return atText(date, timeZone: timeZone)
    }

    public static func weekday(_ date: Date, timeZone: String) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let weekday = calendar.component(.weekday, from: date)
        return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday - 1]
    }

    static func dayDiff(from: String, to: String) -> Int {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: "UTC")
        guard let a = f.date(from: from), let b = f.date(from: to) else { return 99 }
        return Int(round(b.timeIntervalSince(a) / 86400))
    }
}
