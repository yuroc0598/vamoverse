import Foundation

public struct CancelCopyLesson: Sendable, Equatable {
    public let title: String
    public let timeText: String
    public init(title: String, timeText: String) {
        self.title = title
        self.timeText = timeText
    }
}

public struct RosterCancelRow: Sendable, Equatable {
    public let name: String
    public let paymentStatus: String
    public init(name: String, paymentStatus: String) {
        self.name = name
        self.paymentStatus = paymentStatus
    }
}

public struct CancelCopyInput: Sendable, Equatable {
    public let lessons: [CancelCopyLesson]
    public let dateShort: String
    public let told: Int
    public let toldNames: [String]
    public let cardCount: Int
    public let directCount: Int
    public let unpaidNames: [String]
    public let isDay: Bool
    public init(lessons: [CancelCopyLesson], dateShort: String, told: Int, toldNames: [String], cardCount: Int, directCount: Int, unpaidNames: [String], isDay: Bool) {
        self.lessons = lessons
        self.dateShort = dateShort
        self.told = told
        self.toldNames = toldNames
        self.cardCount = cardCount
        self.directCount = directCount
        self.unpaidNames = unpaidNames
        self.isDay = isDay
    }
}

public struct CancelCopy: Sendable, Equatable {
    public let title: String
    public let body: String
    public let confirm: String
    public init(title: String, body: String, confirm: String) {
        self.title = title
        self.body = body
        self.confirm = confirm
    }
}

public enum SessionCancelCopy {
    public static func firstName(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ").first.map(String.init) ?? name
    }

    public static func andList(_ names: [String]) -> String {
        guard names.count > 1 else { return names.joined() }
        return names.dropLast().joined(separator: ", ") + " and " + names.last!
    }

    public static func shortTime(_ date: Date, timeZone: String) -> String {        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        let hour = parts.hour ?? 0
        let minute = parts.minute ?? 0
        let hour12 = hour % 12 == 0 ? 12 : hour % 12
        let period = hour < 12 ? "AM" : "PM"
        return minute == 0 ? "\(hour12) \(period)" : "\(hour12):\(minute < 10 ? "0" : "")\(minute) \(period)"
    }

    public static func playerWhat(kind: String) -> String {
        if kind == "camp" { return "camp day" }
        if kind == "hitting" { return "paid hitting session" }
        return "lesson"
    }

    public static func playerTitle(kind: String) -> String {
        "Cancel this \(playerWhat(kind: kind))?"
    }

    public static func playerConfirm(kind: String) -> String {
        if kind == "camp" { return "Cancel day" }
        if kind == "hitting" { return "Cancel session" }
        return "Cancel lesson"
    }

    public static func campDayMessage(rule: String, refundLine: String) -> String {
        let rule = rule.trimmingCharacters(in: .whitespacesAndNewlines)
        let refund = refundLine.trimmingCharacters(in: .whitespacesAndNewlines)
        if rule.isEmpty { return refund }
        if refund.isEmpty || rule.contains(refund) { return rule }
        return "\(rule) \(refund)"
    }

    public static func campDayCancelToast(hostName: String) -> String {
        "Cancelled. \(firstName(hostName)) is told."
    }

    public static func rosterInput(lessons: [CancelCopyLesson], dateShort: String, roster: [RosterCancelRow], isDay: Bool) -> CancelCopyInput {        let card = roster.filter { $0.paymentStatus == "paid" }.count
        let direct = roster.filter { $0.paymentStatus == "paid_external" }.count
        let unpaid = roster.filter { $0.paymentStatus != "paid" && $0.paymentStatus != "paid_external" }.map { firstName($0.name) }
        return CancelCopyInput(
            lessons: lessons,
            dateShort: dateShort,
            told: roster.count,
            toldNames: Array(roster.map { firstName($0.name) }.prefix(3)),
            cardCount: card,
            directCount: direct,
            unpaidNames: unpaid,
            isDay: isDay
        )
    }

    public static func make(_ input: CancelCopyInput) -> CancelCopy {
        let what = input.lessons.map { "\($0.title) at \($0.timeText)" }.joined(separator: " and ")
        let title = input.isDay
            ? "Cancel everything on \(input.dateShort)?"
            : "Cancel \(input.lessons.first?.title ?? "") on \(input.dateShort)?"
        var lines = ["\(what)."]
        if input.told > 0 {
            let names = input.told <= 3 && !input.toldNames.isEmpty ? ": " + andList(input.toldNames) : ""
            lines.append("\(input.told) \(input.told == 1 ? "player" : "players") will be told\(names).")
        } else {
            lines.append("No one is booked yet.")
        }
        if input.cardCount > 0 {
            lines.append("\(input.cardCount) paid by card \(input.cardCount == 1 ? "gets" : "get") a full refund.")
        }
        if input.directCount > 0 {
            lines.append("\(input.directCount) paid by Venmo or Zelle: You’ll need to send the refund yourself.")
        }
        if !input.unpaidNames.isEmpty {
            lines.append("\(andList(input.unpaidNames)) hadn’t paid yet, so there’s nothing to refund.")
        }
        return CancelCopy(title: title, body: lines.joined(separator: " "), confirm: input.isDay ? "Cancel day" : "Cancel")
    }

    public static func dayInput(_ preview: DayCancelPreview) -> CancelCopyInput {
        let lessons = preview.dayLessons?.map { CancelCopyLesson(title: $0.title, timeText: $0.timeText) }
            ?? preview.items.map { CancelCopyLesson(title: $0.title, timeText: $0.timeText) }
        let told = preview.told ?? preview.names?.count ?? 0
        let toldNames: [String]
        if let names = preview.toldNames ?? preview.names?.map({ firstName($0) }) {
            var seen = Set<String>()
            toldNames = Array(names.filter { seen.insert($0).inserted }.prefix(3))
        } else {
            toldNames = []
        }
        return CancelCopyInput(
            lessons: lessons,
            dateShort: preview.dateShort ?? preview.dayText,
            told: told,
            toldNames: toldNames,
            cardCount: preview.cardCount ?? preview.cardRefunds?.count ?? 0,
            directCount: preview.directCount ?? preview.directRefunds.count,
            unpaidNames: preview.unpaidNames ?? [],
            isDay: true
        )
    }
}
