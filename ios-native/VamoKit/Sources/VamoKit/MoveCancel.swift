import Foundation

public struct MoveBackSum: Decodable, Sendable, Equatable {
    public let way: String
    public let cents: Int
}

public struct CancelMoney: Decodable, Sendable, Equatable {
    public let freeUntil: Date?
    public let freeBecause: String?
    public let paidCents: Int
    public let chargedCents: Int?
    public let owedCents: Int?
    public let reportedCents: Int?
    public let lateFeeCents: Int
    public let cardFeeKeptCents: Int
    public let prepaidUsed: Bool
    public let back: MoveMoneyBack
    public let windowHours: Int?
    public let feePercent: Int?
    public let started: Bool
    public let remainingBillCents: Int?
    public let chargeAt: Date?
    public let receivedCents: Int
    public let comesBackCents: Int
    public let backByWay: [MoveBackSum]

    public var isFree: Bool { freeBecause != nil }

    private enum Keys: String, CodingKey { case freeUntil, freeBecause, paidCents, chargedCents, owedCents, reportedCents, lateFeeCents, cardFeeKeptCents, prepaidUsed, back, windowHours, feePercent, started, remainingBillCents, chargeAt, receivedCents, comesBackCents, backByWay }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        freeUntil = try? c.decodeIfPresent(Date.self, forKey: .freeUntil)
        freeBecause = try? c.decodeIfPresent(String.self, forKey: .freeBecause)
        paidCents = (try? c.decodeIfPresent(Int.self, forKey: .paidCents)) ?? 0
        chargedCents = try? c.decodeIfPresent(Int.self, forKey: .chargedCents)
        owedCents = try? c.decodeIfPresent(Int.self, forKey: .owedCents)
        reportedCents = try? c.decodeIfPresent(Int.self, forKey: .reportedCents)
        lateFeeCents = (try? c.decodeIfPresent(Int.self, forKey: .lateFeeCents)) ?? 0
        cardFeeKeptCents = (try? c.decodeIfPresent(Int.self, forKey: .cardFeeKeptCents)) ?? 0
        prepaidUsed = (try? c.decodeIfPresent(Bool.self, forKey: .prepaidUsed)) ?? false
        back = try c.decode(MoveMoneyBack.self, forKey: .back)
        windowHours = try? c.decodeIfPresent(Int.self, forKey: .windowHours)
        feePercent = try? c.decodeIfPresent(Int.self, forKey: .feePercent)
        started = (try? c.decodeIfPresent(Bool.self, forKey: .started)) ?? false
        remainingBillCents = try? c.decodeIfPresent(Int.self, forKey: .remainingBillCents)
        chargeAt = try? c.decodeIfPresent(Date.self, forKey: .chargeAt)
        receivedCents = (try? c.decodeIfPresent(Int.self, forKey: .receivedCents)) ?? 0
        comesBackCents = (try? c.decodeIfPresent(Int.self, forKey: .comesBackCents)) ?? 0
        backByWay = (try? c.decodeIfPresent([MoveBackSum].self, forKey: .backByWay)) ?? []
    }
}

public struct CancelFeeLine: Decodable, Sendable, Equatable, Identifiable {
    public let dayId: String
    public let day: String
    public let feeCents: Int

    public var id: String { dayId }
}

public struct CancelQuotePlayer: Decodable, Sendable, Equatable, Identifiable {
    public let playerId: String
    public let name: String
    public let bookingId: String?
    public let registrationId: String?
    public let money: CancelMoney
    public let feeLines: [CancelFeeLine]?
    public let days: [EventDayView]?

    public var id: String { playerId }
}

public struct CancelQuote: Decodable, Sendable, Equatable {
    public let version: String
    public let players: [CancelQuotePlayer]
    public let together: CancelMoney?
}

public struct MoveCancelSendRequest: Sendable, Equatable {
    public let playerIds: [String]?
    public let allInSeries: Bool
    public let version: String
    public let reasonKey: String
    public let note: String?

    public init(playerIds: [String]? = nil, allInSeries: Bool = false, version: String, reasonKey: String, note: String? = nil) {
        self.playerIds = playerIds; self.allInSeries = allInSeries
        self.version = version; self.reasonKey = reasonKey; self.note = note
    }
}

public struct MoveOkInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let token: String?
    public let version: String
    public let playerIds: [String]
    public init(changeId: String, token: String? = nil, version: String, playerIds: [String]) {
        self.changeId = changeId; self.token = token; self.version = version; self.playerIds = playerIds
    }
}

public struct MoveCantMakeItInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let token: String?
    public let version: String
    public let playerIds: [String]
    public let reasonKey: String?
    public let note: String?
    public init(changeId: String, token: String? = nil, version: String, playerIds: [String], reasonKey: String? = nil, note: String? = nil) {
        self.changeId = changeId; self.token = token; self.version = version; self.playerIds = playerIds
        self.reasonKey = reasonKey; self.note = note
    }
}

public struct MoveStatusResult: Decodable, Sendable, Equatable {
    public let card: MoveCard?

    private enum Keys: String, CodingKey { case card }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        card = try? c.decodeIfPresent(MoveCard.self, forKey: .card)
    }
}

extension Call where Input == MoveOkInput, Output == MoveStatusResult { public static var okMoveRequest: Self { .init(.okMoveRequest) } }
extension Call where Input == MoveCantMakeItInput, Output == MoveStatusResult { public static var cantMakeItMoveRequest: Self { .init(.cantMakeItMoveRequest) } }

public struct MoveCancelLine: Sendable, Equatable {
    public let label: String
    public let value: String
    public init(label: String, value: String) { self.label = label; self.value = value }
}

public struct MoveCancelQuestion: Sendable, Equatable {
    public let rule: String
    public let sentence: String?
    public let lines: [MoveCancelLine]
    public let button: String
}

public struct MoveCancelScope: Sendable, Equatable {
    public let kind: String
    public let coachFirst: String
    public let timeZone: String
    public let playerName: String?
    public let playerNames: [String]
    public let isSelf: Bool
    public let payMethod: String?
    public let now: Date
    public let dayStartsAt: Date?
    public let dayEndsAt: Date?
    public let sessionTitle: String
    public let count: Int
    public let isTogether: Bool
    public let forLabel: String?
    public let takesCards: Bool?

    public init(kind: String, coachFirst: String, timeZone: String, playerName: String? = nil, playerNames: [String] = [], isSelf: Bool = false, payMethod: String? = nil, now: Date = Business.now(), dayStartsAt: Date? = nil, dayEndsAt: Date? = nil, sessionTitle: String, count: Int, isTogether: Bool = false, forLabel: String? = nil, takesCards: Bool? = nil) {
        self.kind = kind; self.coachFirst = coachFirst; self.timeZone = timeZone
        self.playerName = playerName; self.playerNames = playerNames; self.isSelf = isSelf
        self.payMethod = payMethod; self.now = now
        self.dayStartsAt = dayStartsAt; self.dayEndsAt = dayEndsAt
        self.sessionTitle = sessionTitle; self.count = count; self.isTogether = isTogether
        self.forLabel = forLabel; self.takesCards = takesCards
    }
}

public enum MoveCancelTable {
    public static func dateKind(sessionKind: String) -> String {
        switch sessionKind {
        case "group": "group"
        case "hitting": "hitting"
        case "camp": "camp"
        case "tournament": "tournament"
        default: "lesson"
        }
    }

    public static func title(scope: MoveCancelScope) -> String {
        let session = sessionNoun(scope.sessionTitle)
        switch scope.kind {
        case "lesson": return "Cancel this lesson?"
        case "hitting": return "Cancel this paid hitting session?"
        case "camp":
            if scope.count > 1 { return "Cancel this camp day?" }
            return "Cancel this camp day for \(scope.playerName ?? "")?"
        case "group":
            if scope.count > 1 {
                if scope.count == 2, scope.playerNames.count == 2 {
                    return "Cancel \(scope.playerNames[0]) and \(scope.playerNames[1])’s spots in \(session)?"
                }
                if scope.count == 2 { return "Cancel both spots in \(session)?" }
                return "Cancel \(scope.count) spots in \(session)?"
            }
            if scope.isSelf { return "Cancel your spot in \(session)?" }
            return MoveCancelCopy.cancelSpotTitle(name: scope.playerName ?? "", sessionTitle: session)
        default:
            if scope.count > 1 { return "Cancel \(scope.count) spots in \(session)?" }
            return MoveCancelCopy.cancelSpotTitle(name: scope.playerName ?? "", sessionTitle: session)
        }
    }

    public static func sessionNoun(_ title: String) -> String {
        switch title {
        case "Group lesson": "the group lesson"
        case "Private lesson": "the private lesson"
        case "Paid hitting": "the paid hitting"
        default: title
        }
    }

    public static func whatWhen(scope: MoveCancelScope) -> String? {
        guard let start = scope.dayStartsAt, let end = scope.dayEndsAt else { return nil }
        let range = MoveWhen.dayRange(start: start, end: end, timeZone: scope.timeZone)
        switch scope.kind {
        case "group", "camp", "tournament": return "\(scope.sessionTitle) · \(range)"
        default: return range
        }
    }

    public static func question(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        if money.isFree { return freeQuestion(money: money, scope: scope) }
        if money.backByWay.count > 1 { return mixedQuestion(money: money, scope: scope) }
        if money.prepaidUsed && money.lateFeeCents == 0 && money.back.totalCents == 0 { return prepaidQuestion(money: money, scope: scope) }
        let ways = Set(money.back.lines.map(\.way))
        if money.paidCents == 0 && money.lateFeeCents > 0 {
            if scope.kind == "camp" || scope.kind == "tournament" {
                if !ways.contains("off_bill") && !ways.contains("if_arrived") { return billQuestion(money: money, scope: scope) }
            } else {
                return notPaidQuestion(money: money, scope: scope)
            }
        }
        if ways.contains("if_arrived") { return claimQuestion(money: money, scope: scope) }
        if ways.contains("off_bill") { return billQuestion(money: money, scope: scope) }
        if money.back.totalCents > 0 {
            if ways.contains("coach_sends") { return coachSendsQuestion(money: money, scope: scope) }
            return cardQuestion(money: money, scope: scope)
        }
        return nothingBackQuestion(money: money, scope: scope, coachSends: ways.contains("coach_sends"))
    }

    public static func childLine(name: String, money: CancelMoney, timeZone: String, kind: String = "lesson", now: Date = Business.now()) -> String {
        let back = VamoFormat.money(money.back.totalCents)
        let tail = money.back.lines.contains(where: { $0.way == "off_bill" }) ? "comes off your bill" : "back"
        if money.isFree {
            if let until = money.freeUntil {
                return "\(name): free until \(MoveWhen.cutoff(until, timeZone: timeZone, kind: kind, now: now)) · \(back) \(tail)."
            }
            return "\(name): free until the start · \(back) \(tail)."
        }
        if let until = money.freeUntil {
            return "\(name): free cancelling ended \(MoveWhen.dayTime(until, timeZone: timeZone)) · \(back) \(tail)."
        }
        return "\(name): free cancelling ended · \(back) \(tail)."
    }

    private static func freeQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        let rule: String
        if money.freeBecause == "coach_moved" {
            rule = "\(scope.coachFirst) moved this, so cancelling is free until it starts."
        } else if let until = money.freeUntil {
            rule = "Free to cancel until \(MoveWhen.cutoff(until, timeZone: scope.timeZone, kind: scope.kind, now: scope.now))."
        } else {
            rule = "Free to cancel until it starts."
        }
        var sentence: String
        if !money.back.lines.isEmpty, money.back.lines.allSatisfy({ $0.way == "not_charged" }) {
            if money.freeBecause == "coach_moved" || money.freeBecause == "no_fee" {
                sentence = "Nothing was paid, and the card won’t be charged."
            } else if let until = money.freeUntil {
                sentence = "Nothing was paid, and the card charge on \(MoveWhen.dayTime(until, timeZone: scope.timeZone)) won’t happen."
            } else {
                sentence = "Nothing was paid, and the card won’t be charged."
            }
        } else if let prepaid = prepaidSentence(back: money.back) {
            sentence = prepaid
        } else if let claim = money.back.lines.first(where: { $0.way == "if_arrived" }),
                  !money.back.lines.contains(where: { ($0.way == "card" || $0.way == "coach_sends" || $0.way == "off_bill") && $0.priceCents + $0.cardFeeCents > 0 }) {
            sentence = "If \(scope.coachFirst) already has the \(VamoFormat.money(claim.priceCents + claim.cardFeeCents)), it comes back."
        } else {
            let text = MoveMoneyText.text(back: money.back, coachFirst: scope.coachFirst, done: false)
            if !text.isEmpty {
                sentence = text
                if scope.kind == "camp", money.paidCents == 0, text.contains("comes off your bill.") {
                    let remaining = money.remainingBillCents ?? 0
                    sentence += remaining > 0 ? " \(VamoFormat.money(remaining)) is left to pay." : " Nothing is left to pay."
                }
            } else if money.paidCents == 0 && money.back.totalCents == 0 {
                sentence = scope.payMethod == "cash" ? "Nothing to pay." : "You haven’t paid, so there’s nothing to refund."
            } else {
                sentence = "Nothing is owed."
            }
        }
        return MoveCancelQuestion(rule: rule, sentence: sentence, lines: [], button: kindButton(scope: scope))
    }

    private static func prepaidSentence(back: MoveMoneyBack) -> String? {
        let lessons = back.lines.reduce(0) { $0 + $1.lessons }
        guard lessons > 0 else { return nil }
        let hasMoney = back.lines.contains { $0.lessons == 0 && $0.priceCents + $0.cardFeeCents > 0 }
        guard !hasMoney else { return nil }
        if lessons == 1 { return "You get the prepaid lesson back." }
        return "You get \(lessons) prepaid lessons back."
    }

    private static func shortLate(money: CancelMoney) -> String {
        "It’s less than \(money.windowHours ?? 24) hours away."
    }

    private static func prepaidQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        let rule = "It’s less than \(money.windowHours ?? 24) hours away, so cancelling now uses up this prepaid lesson. Nothing else is charged."
        return MoveCancelQuestion(rule: rule, sentence: nil, lines: [], button: "Cancel and use up the lesson")
    }

    private static func paidLabel(money: CancelMoney, scope: MoveCancelScope) -> String {
        if let days = scope.forLabel { return "Paid for \(days)" }
        guard scope.kind == "camp" else { return "Paid" }
        if scope.isTogether, let start = scope.dayStartsAt {
            return "Paid for \(VamoFormat.date(start, timeZone: scope.timeZone))"
        }
        if let name = scope.playerName { return "Paid for \(name)" }
        return "Paid"
    }

    private static func cardLines(money: CancelMoney, scope: MoveCancelScope) -> [MoveCancelLine] {
        var lines = [MoveCancelLine(label: paidLabel(money: money, scope: scope), value: VamoFormat.money(money.chargedCents ?? money.paidCents))]
        lines.append(MoveCancelLine(label: "Late fee", value: VamoFormat.money(money.lateFeeCents)))
        if money.cardFeeKeptCents > 0 {
            lines.append(MoveCancelLine(label: "Card fee", value: "\(VamoFormat.money(money.cardFeeKeptCents)) · not given back"))
        }
        lines.append(MoveCancelLine(label: "Back to your card", value: VamoFormat.money(money.back.totalCents)))
        return lines
    }

    private static func cardQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        MoveCancelQuestion(rule: shortLate(money: money), sentence: nil, lines: cardLines(money: money, scope: scope),
                           button: "Cancel and get \(VamoFormat.money(money.back.totalCents)) back")
    }

    private static func coachSendsQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        var lines = [MoveCancelLine(label: paidLabel(money: money, scope: scope), value: VamoFormat.money(money.paidCents))]
        lines.append(MoveCancelLine(label: "Late fee", value: VamoFormat.money(money.lateFeeCents)))
        lines.append(MoveCancelLine(label: "\(scope.coachFirst) sends back", value: VamoFormat.money(money.back.totalCents)))
        return MoveCancelQuestion(rule: shortLate(money: money), sentence: nil, lines: lines,
                                  button: "Cancel and get \(VamoFormat.money(money.back.totalCents)) back")
    }

    private static func mixedQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        let reported = money.reportedCents ?? 0
        var lines: [MoveCancelLine] = []
        if money.receivedCents > 0 { lines.append(MoveCancelLine(label: "Paid", value: VamoFormat.money(money.receivedCents))) }
        if reported > 0 {
            let method = money.back.lines.first { $0.way == "if_arrived" }?.method ?? "venmo"
            lines.append(MoveCancelLine(label: "Reported by \(VamoFormat.upperFirst(method))", value: "\(VamoFormat.money(reported)) · waiting for \(scope.coachFirst)"))
        }
        if money.lateFeeCents > 0 { lines.append(MoveCancelLine(label: "Late fee", value: VamoFormat.money(money.lateFeeCents))) }
        if money.cardFeeKeptCents > 0 { lines.append(MoveCancelLine(label: "Card fee", value: "\(VamoFormat.money(money.cardFeeKeptCents)) · not given back")) }
        let labels = ["card": "Back to your card", "coach_sends": "\(scope.coachFirst) sends back", "if_arrived": "\(scope.coachFirst) sends back, if it arrived", "off_bill": "Comes off your bill"]
        for part in money.backByWay {
            if let label = labels[part.way] { lines.append(MoveCancelLine(label: label, value: VamoFormat.money(part.cents))) }
        }
        if let remaining = money.remainingBillCents, remaining > 0 {
            lines.append(MoveCancelLine(label: scope.kind == "tournament" ? "Remaining tournament bill" : "Remaining camp bill", value: "\(VamoFormat.money(remaining))\(scope.takesCards == false ? "" : " before card fee")"))
        }
        return MoveCancelQuestion(rule: shortLate(money: money), sentence: nil, lines: lines,
                                  button: money.comesBackCents > 0 ? "Cancel and get \(VamoFormat.money(money.comesBackCents)) back" : "Cancel with a \(VamoFormat.money(money.lateFeeCents)) late fee")
    }

    private static func claimQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        let rule = scope.kind == "camp"
            ? CampWholeCancel.lateRule(money: money, coachFirst: scope.coachFirst, timeZone: scope.timeZone, withKeeps: true)
            : shortLate(money: money)
        let method = money.back.lines.first(where: { $0.way == "if_arrived" })?.method
        let methodName = method.map(VamoFormat.upperFirst) ?? ""
        let part = money.paidCents > 0 ? money.paidCents : (money.owedCents ?? 0)
        let camp = scope.kind == "camp" || scope.kind == "tournament"
        let reported = max(part, camp ? money.reportedCents ?? 0 : 0)
        var lines = [MoveCancelLine(label: "Reported by \(methodName)", value: "\(VamoFormat.money(reported)) · waiting for \(scope.coachFirst)")]
        if reported > part { lines.append(MoveCancelLine(label: billPaidLabel(money: money, scope: scope), value: VamoFormat.money(part))) }
        lines.append(MoveCancelLine(label: "Late fee", value: VamoFormat.money(money.lateFeeCents)))
        lines.append(MoveCancelLine(label: "\(scope.coachFirst) sends back, if it arrived", value: VamoFormat.money(money.back.totalCents)))
        return MoveCancelQuestion(rule: rule, sentence: nil, lines: lines,
                                  button: "Cancel with a \(VamoFormat.money(money.lateFeeCents)) late fee")
    }

    private static func billQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        let wholeSignup = (scope.kind == "camp" || scope.kind == "tournament") && scope.dayStartsAt == nil
        var rule = CampWholeCancel.lateRule(money: money, coachFirst: scope.coachFirst, timeZone: scope.timeZone, withKeeps: wholeSignup)
        if !wholeSignup, money.feePercent == 50 {
            rule += " \(scope.coachFirst) keeps half of this day’s price."
        } else if !wholeSignup, money.feePercent == 100 {
            rule += " \(scope.coachFirst) keeps all of this day’s price."
        }
        var lines = [MoveCancelLine(label: billPaidLabel(money: money, scope: scope), value: VamoFormat.money(money.paidCents > 0 ? money.paidCents : (money.owedCents ?? 0)))]
        lines.append(MoveCancelLine(label: "Late fee", value: VamoFormat.money(money.lateFeeCents)))
        lines.append(MoveCancelLine(label: "Comes off your bill", value: VamoFormat.money(money.back.totalCents)))
        if let remaining = money.remainingBillCents {
            let tail = scope.takesCards == false ? "" : " before card fee"
            lines.append(MoveCancelLine(label: scope.kind == "camp" ? "Remaining camp bill" : "Remaining tournament bill", value: "\(VamoFormat.money(remaining))\(tail)"))
        }
        let feeButton = money.back.totalCents > 0 || ((scope.kind == "camp" || scope.kind == "tournament") && money.paidCents == 0 && money.lateFeeCents > 0)
        let button = feeButton
            ? "Cancel with a \(VamoFormat.money(money.lateFeeCents)) late fee"
            : MoveCancelCopy.noRefund
        return MoveCancelQuestion(rule: rule, sentence: nil, lines: lines, button: button)
    }

    private static func notPaidQuestion(money: CancelMoney, scope: MoveCancelScope) -> MoveCancelQuestion {
        MoveCancelQuestion(rule: shortLate(money: money), sentence: nil,
                           lines: [MoveCancelLine(label: "Late fee", value: VamoFormat.money(money.lateFeeCents))],
                           button: "Cancel and still pay \(VamoFormat.money(money.lateFeeCents))")
    }

    private static func billPaidLabel(money: CancelMoney, scope: MoveCancelScope) -> String {
        if scope.kind == "camp", let forLabel = scope.forLabel, money.paidCents == 0 {
            return "For \(forLabel)"
        }
        if scope.kind == "camp", let start = scope.dayStartsAt {
            return "For \(VamoFormat.date(start, timeZone: scope.timeZone))"
        }
        return paidLabel(money: money, scope: scope)
    }

    private static func nothingBackQuestion(money: CancelMoney, scope: MoveCancelScope, coachSends: Bool) -> MoveCancelQuestion {
        let rule: String
        if money.started && scope.kind == "camp" {
            rule = "The camp has started, so nothing comes back."
        } else {
            rule = shortLate(money: money)
        }
        let lines: [MoveCancelLine]
        if coachSends {
            lines = [
                MoveCancelLine(label: paidLabel(money: money, scope: scope), value: VamoFormat.money(money.paidCents)),
                MoveCancelLine(label: "Late fee", value: VamoFormat.money(money.lateFeeCents)),
                MoveCancelLine(label: "\(scope.coachFirst) sends back", value: VamoFormat.money(money.back.totalCents)),
            ]
        } else {
            lines = cardLines(money: money, scope: scope)
        }
        return MoveCancelQuestion(rule: rule, sentence: nil, lines: lines, button: MoveCancelCopy.noRefund)
    }

    private static func kindButton(scope: MoveCancelScope) -> String {
        switch scope.kind {
        case "lesson": "Cancel lesson"
        case "hitting": "Cancel session"
        case "group": scope.count > 1 ? MoveCancelCopy.cancelSpots : MoveCancelCopy.cancelSpot
        case "camp": "Cancel day"
        default: scope.count > 1 ? MoveCancelCopy.cancelSpots : MoveCancelCopy.cancelSpot
        }
    }
}

public enum MoveWhatChanged {
    public static let generic = "This booking changed in the meantime. Nothing was cancelled."

    public static func line(old: CancelMoney, fresh: CancelMoney, kind: String, timeZone: String) -> String? {
        let tail: String? = fresh.paidCents > 0 ? "The refund is now \(VamoFormat.money(fresh.back.totalCents))."
            : kind == "camp" && fresh.lateFeeCents > 0 ? "The late fee is now \(VamoFormat.money(fresh.lateFeeCents))." : nil
        if fresh.started && !old.started {
            if kind == "tournament" {
                return ["The tournament has started.", "Nothing was cancelled.", tail].compactMap { $0 }.joined(separator: " ")
            }
            if kind == "camp" {
                return ["The camp has started.", "Nothing was cancelled.", tail].compactMap { $0 }.joined(separator: " ")
            }
            return generic
        }
        if old.isFree && !fresh.isFree {
            if let until = fresh.freeUntil {
                return ["Free cancelling ended \(MoveWhen.dayTime(until, timeZone: timeZone)).", "Nothing was cancelled.", tail].compactMap { $0 }.joined(separator: " ")
            }
            return ["Free cancelling ended.", "Nothing was cancelled.", tail].compactMap { $0 }.joined(separator: " ")
        }
        return generic
    }
}

public enum MoveReasonList {
    public static let ordered: [(key: String, label: String)] = [
        ("court_availability", "Court availability"),
        ("weather", "Weather"),
        ("sick", "Sick"),
        ("injury", "Injury"),
        ("work_school", "Work or school"),
        ("other", "Other"),
    ]

    public static let newTimeDoesntWork = ("new_time_doesnt_work", "New time doesn’t work")
    public static let newPlaceDoesntWork = ("new_place_doesnt_work", "New place doesn’t work")

    public static func label(key: String?) -> String? {
        guard let key else { return nil }
        if key == newTimeDoesntWork.0 { return newTimeDoesntWork.1 }
        if key == newPlaceDoesntWork.0 { return newPlaceDoesntWork.1 }
        return ordered.first { $0.key == key }?.label
    }

    public static func prefill(changesTime: Bool, changesPlace: Bool) -> (key: String, label: String) {
        if changesPlace && !changesTime { return newPlaceDoesntWork }
        return newTimeDoesntWork
    }
}

public enum MoveCancelCopy {
    public static let cantMakeItTitle = "Can’t make it?"

    public static func menuRuleLine(money: CancelMoney, coachFirst: String, timeZone: String, kind: String, now: Date = Business.now()) -> String {
        if money.started {
            return "It has started, so it can’t be cancelled here. Message \(coachFirst) instead."
        }
        if money.freeBecause == "coach_moved" {
            return "\(coachFirst) moved this, so cancelling is free until it starts."
        }
        if money.freeBecause != nil {
            guard let until = money.freeUntil else { return "Free to cancel until it starts." }
            return "Free to cancel until \(MoveWhen.cutoff(until, timeZone: timeZone, kind: kind, now: now))."
        }
        if money.prepaidUsed {
            return "It’s less than \(money.windowHours ?? 24) hours away, so cancelling now uses up this prepaid \(kind == "hitting" ? "session" : "lesson")."
        }
        let rule = lateRuleLine(windowHours: money.windowHours, kind: kind, freeUntil: money.freeUntil, timeZone: timeZone)
        return money.lateFeeCents > 0 ? "\(rule) \(coachFirst) charges \(VamoFormat.money(money.lateFeeCents)) to cancel now." : rule
    }

    public static func lateRuleLine(windowHours: Int?, kind: String, freeUntil: Date?, timeZone: String) -> String {
        if (kind == "camp" || kind == "tournament"), let until = freeUntil {
            return "Free cancelling ended \(MoveWhen.dayTime(until, timeZone: timeZone))."
        }
        return "It’s less than \(windowHours ?? 24) hours away."
    }

    public static let whoIsntComing = "Who isn’t coming?"
    public static let both = "Both"
    public static let back = "Back"
    public static let reason = "Reason"
    public static let notePrompt = "Add a note (optional)"
    public static let chooseReason = "Choose a reason first."
    public static let cancelSpot = "Cancel spot"
    public static let cancelSpots = "Cancel spots"
    public static let noRefund = "Cancel with no refund"
    public static let ok = "OK"
    public static let cantMakeIt = "Can’t make it"

    public static func cancelSpotTitle(name: String, sessionTitle: String) -> String {
        "Cancel \(name)’s spot in \(sessionTitle)?"
    }

    public static func freeTerms(freeUntil: Date?, timeZone: String, back: String, kind: String = "lesson", now: Date = Business.now()) -> String {
        guard let freeUntil else { return back }
        return "Free to cancel until \(MoveWhen.cutoff(freeUntil, timeZone: timeZone, kind: kind, now: now)). \(back)"
    }

    public static func movedTerms(coachFirst: String, back: String) -> String {
        "\(coachFirst) moved this, so cancelling is free until it starts. \(back)"
    }

    public static func seesThis(coachFirst: String) -> String {
        "\(coachFirst) sees this."
    }

    public static func staysBooked(names: [String]) -> String {
        if names.count == 1, let name = names.first { return "\(name) stays booked." }
        return "\(andList(names)) stay booked."
    }

    public static func spotCancelled(name: String, others: [String], coachFirst: String) -> String {
        spotCancelled(name: name, others: others, coachFirst: coachFirst, noun: "spot")
    }

    public static func spotCancelled(name: String, others: [String], coachFirst: String, noun: String) -> String {
        if others.isEmpty {
            if noun == "lesson" || noun == "session" { return MoveCopy.cancelledTold(coachFirst: coachFirst) }
            return "\(name)’s \(noun) cancelled. \(coachFirst) is told."
        }
        if others.count == 1, let other = others.first { return "\(name)’s \(noun) cancelled. \(other) is still booked. \(coachFirst) is told." }
        return "\(name)’s \(noun) cancelled. \(andList(others)) are still booked. \(coachFirst) is told."
    }

    public static func spotsCancelled(names: [String], coachFirst: String) -> String {
        return "Spots cancelled. \(coachFirst) is told."
    }

    public static func alreadyCancelled(noun: String) -> String {
        "This \(noun) was already cancelled. Nothing changed."
    }

    public static func startedMeanwhile(coachFirst: String) -> String {
        "It has started, so it can’t be cancelled here. Message \(coachFirst) instead."
    }

    public static func prepaidUsedLine(count: Int, left: Int) -> String {
        "\(count) prepaid lesson\(count == 1 ? "" : "s") used · \(left) left"
    }

    public static func prepaidBackLine(count: Int, left: Int) -> String {
        "\(count) prepaid lesson\(count == 1 ? "" : "s") is back · \(left) left."
    }

    public static func andList(_ names: [String]) -> String {        switch names.count {
        case 0: ""
        case 1: names[0]
        case 2: "\(names[0]) and \(names[1])"
        default: "\(names.dropLast().joined(separator: ", ")), and \(names.last ?? "")"
        }
    }
}
