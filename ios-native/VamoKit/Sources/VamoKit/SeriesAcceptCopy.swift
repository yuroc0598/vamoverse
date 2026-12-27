import Foundation

public enum SeriesAcceptCopy: Sendable {
    public static let howToPay = "How to pay"
    public static let otherWays = "Other ways"
    public static let close = "Close"
    public static let nextAddCard = "Next: add your card"
    public static let inviteEnded = "The invite ended. Nothing was booked or charged."

    public static func title(kind: String, sessionTitle: String, coach: String) -> String {
        if kind == "group" || kind == "semi_private" || kind == "camp" || kind == "tournament" { return sessionTitle }
        if kind == "hitting" { return "Paid hitting with \(coach)" }
        return "Private lessons with \(coach)"
    }

    public static func datesLine(kidName: String?, seriesText: String) -> String {
        if let kidName { return "\(kidName) · \(seriesText)" }
        return seriesText
    }

    public static func answerByLine(date: Date, timeZone: String) -> String {
        "Answer by \(VamoFormat.date(date, timeZone: timeZone)) at \(VamoFormat.hourTime(date, timeZone: timeZone))"
    }

    public static func amountLine(unitCents: Int) -> String {
        "\(VamoFormat.money(unitCents)) a lesson"
    }

    public static func allLessonsLine(count: Int) -> String {
        "All \(count) lessons"
    }

    public static func payBeforeEachLine(unitCents: Int) -> String {
        "You pay \(VamoFormat.money(unitCents)) before each lesson."
    }

    public static let cardChargedDayBeforeLine = "Your card is charged the day before each lesson."

    public static func cancelTermsLine(windowHours: Int, lateCents: Int, unitCents: Int, firstWithinWindow: Bool, players: Int = 1, perDateFees: String? = nil) -> String {
        if lateCents == 0 || windowHours <= 0 { return "Every lesson is free to cancel until it starts." }
        let hours = WeeklyPayCopy.hoursText(windowHours)
        let tail: String
        if let perDateFees {
            tail = "If you cancel a lesson later, \(perDateFees)."
        } else {
            var share = lateShare(lateCents: lateCents, unitCents: unitCents)
            if players > 1 { share += ", for each player" }
            tail = "If you cancel a lesson later, the late fee is \(VamoFormat.money(lateCents)), \(share)."
        }
        if firstWithinWindow {
            return "The first lesson is less than \(hours) away, so it can’t be cancelled for free. The others are free to cancel until \(hours) before. \(tail)"
        }
        return "Each lesson is free to cancel until \(hours) before. \(tail)"
    }

    public static func lateShare(lateCents: Int, unitCents: Int) -> String {
        if unitCents > 0, lateCents * 2 == unitCents { return "half the price" }
        if unitCents > 0, lateCents == unitCents { return "the full price" }
        if unitCents > 0 { return "\(lateCents * 100 / unitCents)% of the price" }
        return "a late fee"
    }

    public static func wayLabel(method: String) -> String {
        PayWayCopy.label(method)
    }

    public static func orderedWays(_ series: [BookingDetail.ConfirmAll.Series]) -> [BookingDetail.ConfirmAll.Series] {
        let rank = ["venmo": 0, "card": 1]
        return series.enumerated().sorted {
            (rank[$0.element.method] ?? 2, $0.offset) < (rank[$1.element.method] ?? 2, $1.offset)
        }.map(\.element)
    }
}
