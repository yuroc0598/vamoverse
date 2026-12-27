import Foundation

public struct MoveReason: Codable, Sendable, Equatable, Hashable {
    public let key: String
    public let label: String
}

public struct MoveEndedBy: Codable, Sendable, Equatable, Hashable {
    public let name: String
    public let isYou: Bool
}

public struct MoveCounts: Codable, Sendable, Equatable, Hashable {
    public let accepted: Int
    public let declined: Int
    public let pending: Int
    public let total: Int
}

public struct MoveEndpoint: Codable, Sendable, Equatable, Hashable {
    public let startsAt: Date
    public let endsAt: Date
    public let place: String?
}

public struct MoveIfMoves: Codable, Sendable, Equatable, Hashable {
    public let freeCancelUntil: Date?
    public let chargeAt: Date?
    public let chargedAtOnce: Bool

    private enum Keys: String, CodingKey { case freeCancelUntil, chargeAt, chargedAtOnce }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        freeCancelUntil = try? c.decodeIfPresent(Date.self, forKey: .freeCancelUntil)
        chargeAt = try? c.decodeIfPresent(Date.self, forKey: .chargeAt)
        chargedAtOnce = (try? c.decodeIfPresent(Bool.self, forKey: .chargedAtOnce)) ?? false
    }
}

public struct MoveClash: Codable, Sendable, Equatable, Hashable {
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
}

public struct MoveMoneyBackLine: Codable, Sendable, Equatable, Hashable {
    public let way: String
    public let method: String?
    public let priceCents: Int
    public let cardFeeCents: Int
    public let lessons: Int

    private enum Keys: String, CodingKey { case way, method, priceCents, cardFeeCents, lessons }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        way = (try? c.decodeIfPresent(String.self, forKey: .way)) ?? "nothing"
        method = try? c.decodeIfPresent(String.self, forKey: .method)
        priceCents = (try? c.decodeIfPresent(Int.self, forKey: .priceCents)) ?? 0
        cardFeeCents = (try? c.decodeIfPresent(Int.self, forKey: .cardFeeCents)) ?? 0
        lessons = (try? c.decodeIfPresent(Int.self, forKey: .lessons)) ?? 0
    }
}

public struct MoveMoneyBack: Codable, Sendable, Equatable, Hashable {
    public let totalCents: Int
    public let lines: [MoveMoneyBackLine]

    private enum Keys: String, CodingKey { case totalCents, lines }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        totalCents = (try? c.decodeIfPresent(Int.self, forKey: .totalCents)) ?? 0
        lines = (try? c.decodeIfPresent([MoveMoneyBackLine].self, forKey: .lines)) ?? []
    }
}

public struct MoveIfAccepts: Codable, Sendable, Equatable, Hashable {
    public let short: String
    public let long: String
}

public struct MoveBooking: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let bookingId: String?
    public let registrationId: String?
    public let playerId: String
    public let state: String
    public let ifMoves: MoveIfMoves
    public let ifAccepts: MoveIfAccepts?
    public let back: MoveMoneyBack
    public let clashes: [MoveClash]

    public var id: String { bookingId ?? registrationId ?? playerId }

    private enum Keys: String, CodingKey { case bookingId, registrationId, playerId, state, ifMoves, ifAccepts, back, clashes }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        bookingId = try? c.decodeIfPresent(String.self, forKey: .bookingId)
        registrationId = try? c.decodeIfPresent(String.self, forKey: .registrationId)
        playerId = try c.decode(String.self, forKey: .playerId)
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? "booked"
        ifMoves = try c.decode(MoveIfMoves.self, forKey: .ifMoves)
        ifAccepts = try? c.decodeIfPresent(MoveIfAccepts.self, forKey: .ifAccepts)
        back = try c.decode(MoveMoneyBack.self, forKey: .back)
        clashes = (try? c.decodeIfPresent([MoveClash].self, forKey: .clashes)) ?? []
    }
}

public struct MovePlayerFamily: Codable, Sendable, Equatable, Hashable {
    public let userId: String
    public let name: String
}

public struct MovePlayer: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let playerId: String
    public let name: String
    public let family: MovePlayerFamily?
    public let answer: String?
    public let allowed: [String]

    public var id: String { playerId }
    public var isPending: Bool { answer == nil || answer == "pending" }

    private enum Keys: String, CodingKey { case playerId, name, family, answer, allowed }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        playerId = try c.decode(String.self, forKey: .playerId)
        name = try c.decode(String.self, forKey: .name)
        family = try? c.decodeIfPresent(MovePlayerFamily.self, forKey: .family)
        answer = try? c.decodeIfPresent(String.self, forKey: .answer)
        allowed = (try? c.decodeIfPresent([String].self, forKey: .allowed)) ?? []
    }
}

public struct MoveDate: Codable, Sendable, Equatable, Hashable, Identifiable {
    public let sessionId: String?
    public let dayId: String?
    public let title: String
    public let timezone: String
    public let kind: String
    public let changes: [String]
    public let old: MoveEndpoint
    public let new: MoveEndpoint
    public let oldPlace: String?
    public let newPlace: String?
    public let state: String
    public let bookings: [MoveBooking]

    public var id: String { sessionId ?? dayId ?? title }
    public var changesTime: Bool { changes.contains("time") }
    public var changesPlace: Bool { changes.contains("place") }

    private enum Keys: String, CodingKey { case sessionId, dayId, title, timezone, kind, changes, old, new, oldPlace, newPlace, state, bookings }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        sessionId = try? c.decodeIfPresent(String.self, forKey: .sessionId)
        dayId = try? c.decodeIfPresent(String.self, forKey: .dayId)
        title = try c.decode(String.self, forKey: .title)
        timezone = try c.decode(String.self, forKey: .timezone)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? "group"
        changes = (try? c.decodeIfPresent([String].self, forKey: .changes)) ?? []
        old = try c.decode(MoveEndpoint.self, forKey: .old)
        new = try c.decode(MoveEndpoint.self, forKey: .new)
        oldPlace = try? c.decodeIfPresent(String.self, forKey: .oldPlace)
        newPlace = try? c.decodeIfPresent(String.self, forKey: .newPlace)
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? "open"
        bookings = (try? c.decodeIfPresent([MoveBooking].self, forKey: .bookings)) ?? []
    }
}

public struct MoveCard: Codable, Sendable, Equatable, Hashable {
    public let changeId: String
    public let version: String
    public let kind: String
    public let askedBy: String
    public let askedByName: String
    public let state: String
    public let appliedBy: String?
    public let endReason: String?
    public let endedBy: MoveEndedBy?
    public let replacedBy: String?
    public let reason: MoveReason?
    public let note: String?
    public let ifDeclined: String?
    public let answerBy: Date
    public let coachAnswer: String?
    public let dates: [MoveDate]
    public let players: [MovePlayer]
    public let counts: MoveCounts
    public let allowed: [String]

    public var isClass: Bool { kind == "class" }
    public var isOpen: Bool { state == "open" }
    /// Dates that really moved: a date cancelled before the answer stays out everywhere after it.
    public var movedDates: [MoveDate] { dates.filter { $0.state != "cancelled" } }
    public var canAnswer: Bool { allowed.contains("answer") }
    public var pendingPlayers: [MovePlayer] { players.filter(\.isPending) }

    public func booking(playerId: String, in date: MoveDate) -> MoveBooking? {
        date.bookings.first { $0.playerId == playerId }
    }

    private enum Keys: String, CodingKey {
        case changeId, version, kind, askedBy, askedByName, state, appliedBy, endReason, endedBy, replacedBy,
             reason, note, ifDeclined, answerBy, coachAnswer, dates, players, counts, allowed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        changeId = try c.decode(String.self, forKey: .changeId)
        version = (try? c.decodeIfPresent(String.self, forKey: .version)) ?? ""
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? ""
        askedBy = (try? c.decodeIfPresent(String.self, forKey: .askedBy)) ?? ""
        askedByName = (try? c.decodeIfPresent(String.self, forKey: .askedByName)) ?? ""
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? ""
        appliedBy = try? c.decodeIfPresent(String.self, forKey: .appliedBy)
        endReason = try? c.decodeIfPresent(String.self, forKey: .endReason)
        endedBy = try? c.decodeIfPresent(MoveEndedBy.self, forKey: .endedBy)
        replacedBy = try? c.decodeIfPresent(String.self, forKey: .replacedBy)
        reason = try? c.decodeIfPresent(MoveReason.self, forKey: .reason)
        note = try? c.decodeIfPresent(String.self, forKey: .note)
        ifDeclined = try? c.decodeIfPresent(String.self, forKey: .ifDeclined)
        answerBy = (try c.decodeIfPresent(Date.self, forKey: .answerBy)) ?? .distantPast
        coachAnswer = try? c.decodeIfPresent(String.self, forKey: .coachAnswer)
        dates = (try? c.decodeIfPresent([MoveDate].self, forKey: .dates)) ?? []
        players = (try? c.decodeIfPresent([MovePlayer].self, forKey: .players)) ?? []
        counts = (try? c.decodeIfPresent(MoveCounts.self, forKey: .counts)) ?? MoveCounts(accepted: 0, declined: 0, pending: 0, total: 0)
        allowed = (try? c.decodeIfPresent([String].self, forKey: .allowed)) ?? []
    }
}

public enum MoveWhen {
    public static func shortTime(_ date: Date, timeZone: String) -> String {
        SessionMoveClash.shortTime(date, timeZone: timeZone)
    }

    public static func shortDayTime(_ date: Date, timeZone: String) -> String {
        let weekday = VamoFormat.weekdayTime(date, timeZone: timeZone).split(separator: " ").first.map(String.init) ?? ""
        return "\(weekday) \(shortTime(date, timeZone: timeZone))"
    }

    public static func dayRange(start: Date, end: Date, timeZone: String) -> String {
        "\(VamoFormat.date(start, timeZone: timeZone)) · \(SessionMoveClash.shortRange(start: start, end: end, timeZone: timeZone))"
    }

    public static func dayTime(_ date: Date, timeZone: String) -> String {
        "\(VamoFormat.date(date, timeZone: timeZone)) at \(shortTime(date, timeZone: timeZone))"
    }

    public static func headline(time: String, place: String?, changes: [String]) -> String {
        let placeOnly = changes.count == 1 && changes.first == "place"
        let both = changes.contains("time") && changes.contains("place")
        if placeOnly { return place ?? time }
        if both, let place { return time.isEmpty ? place : "\(time) · \(place)" }
        return time
    }

    public static func cutoff(_ date: Date, timeZone: String, kind: String, now: Date = Business.now()) -> String {
        if kind == "camp" || kind == "tournament" {
            return dayTime(date, timeZone: timeZone)
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let startOfToday = calendar.startOfDay(for: now)
        let startOfDate = calendar.startOfDay(for: date)
        let days = calendar.dateComponents([.day], from: startOfToday, to: startOfDate).day ?? 99
        if days <= 0 {
            return "today \(shortTime(date, timeZone: timeZone))"
        }
        if days <= 6 {
            return shortDayTime(date, timeZone: timeZone)
        }
        return dayTime(date, timeZone: timeZone)
    }
}

public enum MoveReasonIcon {
    public static func symbol(key: String?) -> String {
        switch key {
        case "court_availability": "mappin.slash"
        case "weather": "cloud.rain"
        case "sick": "thermometer"
        case "injury": "bandage"
        case "work_school": "briefcase"
        case "new_time_doesnt_work": "clock"
        case "new_place_doesnt_work": "mappin"
        default: "ellipsis.circle"
        }
    }
}

public enum MoveMoneyText {
    public static func sentences(back: MoveMoneyBack, coachFirst: String, done: Bool) -> [String] {
        var out: [String] = []
        let lessons = back.lines.reduce(0) { $0 + $1.lessons }
        if lessons > 0 {
            let noun = lessons == 1 ? "prepaid lesson" : "prepaid lessons"
            if lessons == 1 {
                out.append(done ? "The prepaid lesson went back." : "1 prepaid lesson goes back.")
            } else {
                out.append("\(lessons) \(noun) \(done ? "went" : "go") back.")
            }
        }
        for line in back.lines where line.way == "card" {
            let all = VamoFormat.money(line.priceCents + line.cardFeeCents)
            var tail = ""
            if line.cardFeeCents > 0 {
                tail = " (\(VamoFormat.money(line.priceCents)) + \(VamoFormat.money(line.cardFeeCents)) card fee)"
            }
            out.append("\(all) \(done ? "went" : "goes") back to your card\(tail).")
        }
        for line in back.lines where line.way == "coach_sends" {
            let all = VamoFormat.money(line.priceCents + line.cardFeeCents)
            out.append(done ? "\(coachFirst) sent \(all) back\(methodTail(line.method))." : "\(coachFirst) sends \(all) back\(methodTail(line.method)).")
        }
        for line in back.lines where line.way == "if_arrived" {
            let all = VamoFormat.money(line.priceCents + line.cardFeeCents)
            out.append(done ? "\(all) came back, if it arrived." : "\(all) comes back, if it arrived.")
        }
        for line in back.lines where line.way == "off_bill" {
            let all = VamoFormat.money(line.priceCents + line.cardFeeCents)
            out.append(done ? "\(all) came off your bill." : "\(all) comes off your bill.")
        }
        for line in back.lines where line.way == "not_charged" {
            let all = VamoFormat.money(line.priceCents + line.cardFeeCents)
            out.append("The planned \(all) card charge is dropped.")
        }
        return out
    }

    public static func text(back: MoveMoneyBack, coachFirst: String, done: Bool) -> String {
        sentences(back: back, coachFirst: coachFirst, done: done).joined(separator: " ")
    }

    private static func methodTail(_ method: String?) -> String {
        switch method {
        case "cash": " in cash"
        case "venmo": " by Venmo"
        case "zelle": " by Zelle"
        case nil: ""
        case let other?: " by \(VamoFormat.upperFirst(other))"
        }
    }
}

public enum MoveCopy {
    public static func answerTitle(newStartsAt: Date, timeZone: String) -> String {
        "Who can make \(MoveWhen.dayTime(newStartsAt, timeZone: timeZone))?"
    }

    public static let currentTime = "Current time"
    public static let newTime = "New time"
    public static let currentPlace = "Current place"
    public static let newPlace = "New place"
    public static let reason = "Reason"
    public static let close = "Close"
    public static let sendAnswers = "Send answers"
    public static let answerEachChild = "Answer for each child"
    public static let acceptChange = "Accept change"
    public static let decline = "Decline"
    public static let missingAnswers = "Answer for each child."
    public static let changedAskAgain = "The request changed. Check it again."

    public static func ifMovesTerms(freeCancelUntil: Date?, timeZone: String, noun: String) -> String? {
        guard let freeCancelUntil else { return nil }
        return "If the \(noun) moves: free to cancel until \(MoveWhen.shortDayTime(freeCancelUntil, timeZone: timeZone))."
    }

    public static func separateAnswersNote(oldStartsAt: Date, timeZone: String) -> String {
        "Each child gets a separate answer. If you decline and the class moves, that child comes off this date only, at no charge. If it stays at \(MoveWhen.dayTime(oldStartsAt, timeZone: timeZone)), that child keeps the spot."
    }

    public static func missingByDeadline(answerBy: Date, timeZone: String, noun: String) -> String {
        "If any reply is missing by \(MoveWhen.dayTime(answerBy, timeZone: timeZone)), the \(noun) stays at its current time."
    }

    public static func movedToast(newStart: Date, newEnd: Date, timeZone: String, coachFirst: String) -> String {
        "Moved to \(MoveWhen.dayRange(start: newStart, end: newEnd, timeZone: timeZone)). \(coachFirst) is told."
    }

    /// The accept notice: the moved count for several dates, the single sentence for one.
    public static func appliedToast(card: MoveCard, date: MoveDate, coachFirst: String) -> String {
        if card.movedDates.count > 1 { return MoveCoachCopy.movedLine(card: card) }
        return movedToast(newStart: date.new.startsAt, newEnd: date.new.endsAt, timeZone: date.timezone, coachFirst: coachFirst)
    }

    public static func waitingToast(coachFirst: String) -> String {
        "\(coachFirst) is told. Waiting for others."
    }

    public static func answeredWaitingLine(kind: String, pending: Int, yes: [String], no: [String], coachFirst: String) -> String? {
        guard kind != "one_on_one", pending == 0 else { return nil }
        if !yes.isEmpty, !no.isEmpty {
            return "You accepted for \(MoveCardShown.andList(yes)) and declined for \(MoveCardShown.andList(no)). Waiting for others."
        }
        if !no.isEmpty {
            return "Declined. \(coachFirst) was told."
        }
        if !yes.isEmpty {
            return "You accepted. \(waitingToast(coachFirst: coachFirst))"
        }
        return nil
    }

    public static func staysToast(oldStart: Date, timeZone: String, coachFirst: String) -> String {
        "The class stays at \(MoveWhen.dayTime(oldStart, timeZone: timeZone)). \(coachFirst) is told."
    }

    public static func keptToast(oldStart: Date, oldEnd: Date, timeZone: String, coachFirst: String) -> String {
        "\(coachFirst) kept \(MoveWhen.dayRange(start: oldStart, end: oldEnd, timeZone: timeZone))."
    }

    public static func wantsToMoveBox(coachFirst: String, noun: String) -> String {
        "\(coachFirst) wants to move this \(noun)"
    }

    public static func oneAnswerCovers(count: Int) -> String {
        "One answer covers all \(count) dates."
    }

    public static func lessonNoun(kind: String) -> String {
        kind == "hitting" ? "session" : "lesson"
    }

    public static func whatText(changesTime: Bool, changesPlace: Bool) -> String {
        if changesTime && changesPlace { return "time and place" }
        if changesPlace { return "place" }
        return "time"
    }

    public static func answerTitleMulti(what: String) -> String {
        "Who can make the new \(what)?"
    }

    public static func oldOneText(changesTime: Bool, oldStartsAt: Date, oldEndsAt: Date, oldPlace: String?, timeZone: String) -> String {
        if changesTime {
            return MoveWhen.dayRange(start: oldStartsAt, end: oldEndsAt, timeZone: timeZone)
        }
        return oldPlace ?? ""
    }

    public static func declineExplainer(ifDeclined: String?, kind: String, playerCount: Int, firstPlayerName: String, dateCount: Int, lessonNoun: String, stays: String) -> String {
        if kind == "one_on_one" {
            if ifDeclined == "cancel" {
                let what = dateCount > 1 ? "all \(dateCount) \(lessonNoun)s are" : "the \(lessonNoun) is"
                return "If you decline, \(what) cancelled. You won’t be charged. Anything already paid is refunded."
            }
            return "If you decline, the \(lessonNoun) stays at \(stays)."
        }
        if playerCount > 1 {
            return "Each child gets a separate answer. If you decline and the class moves, that child comes off this date only, at no charge. If it stays at \(stays), that child keeps the spot."
        }
        return "If you decline and the class moves, \(firstPlayerName) comes off this date only, at no charge. If it stays at \(stays), \(firstPlayerName) keeps the spot."
    }

    public static func deadlineLine(answerBy: Date, timeZone: String, kind: String, dateKind: String, changesTime: Bool, lessonNoun: String) -> String {
        let by = MoveWhen.dayTime(answerBy, timeZone: timeZone)
        let word = changesTime ? "time" : "place"
        if kind == "one_on_one" {
            return "No answer by \(by)? The \(lessonNoun) stays at its current \(word)."
        }
        if dateKind == "camp" {
            return "If any reply is missing by \(by), the camp day stays at its current \(word)."
        }
        return "If any reply is missing by \(by), the class stays at its current \(word)."
    }

    public static func dateHeadline(changesTime: Bool, oldStartsAt: Date, oldEndsAt: Date, newStartsAt: Date, newEndsAt: Date, timeZone: String) -> String {
        let day = VamoFormat.date(oldStartsAt, timeZone: timeZone)
        let oldRange = SessionMoveClash.shortRange(start: oldStartsAt, end: oldEndsAt, timeZone: timeZone)
        if changesTime {
            let newRange = SessionMoveClash.shortRange(start: newStartsAt, end: newEndsAt, timeZone: timeZone)
            return "\(day) · \(oldRange) → \(newRange)"
        }
        return "\(day) · \(oldRange)"
    }

    public static func declineMultiIntro(coachFirst: String, what: String, count: Int) -> String {
        "\(coachFirst) chose to cancel if the new \(what) doesn’t work. Declining cancels \(count == 2 ? "both" : "all \(count)"):"
    }

    public static func noun(kind: String) -> String {
        switch kind {
        case "group": "class"
        case "lesson": "lesson"
        case "hitting": "session"
        case "camp": "camp day"
        case "tournament": "tournament"
        default: "session"
        }
    }

    public static func cantMakeTitle(newStartsAt: Date, timeZone: String) -> String {
        "Can’t make \(MoveWhen.dayTime(newStartsAt, timeZone: timeZone))?"
    }

    public static func classDeclineOff(name: String, back: String) -> String {
        "If the class moves, \(name) comes off this date only, at no charge. \(back)"
    }

    public static func classDeclineStays(name: String, oldStartsAt: Date, timeZone: String) -> String {
        "If it stays at \(MoveWhen.dayTime(oldStartsAt, timeZone: timeZone)), \(name) keeps the spot."
    }

    public static func declineFor(name: String) -> String {
        "Decline for \(name)"
    }

    public static let goBack = "Go back"

    public static func oneDeclinedKept(day: MoveDate, coachFirst: String) -> String {
        let at = MoveWhen.headline(time: MoveWhen.dayTime(day.old.startsAt, timeZone: day.timezone), place: day.oldPlace ?? day.old.place, changes: day.changes)
        return "Declined. It stays at \(at). \(coachFirst) is told."
    }

    public static func oneDeclineCancelTitle(count: Int, noun: String) -> String {
        "Decline and cancel \(count == 1 ? noun : "\(count) \(noun)s")?"
    }

    public static func oneDeclineCancel(count: Int, noun: String) -> String {
        "Decline and cancel \(count == 1 ? noun : "\(count) \(noun)s")"
    }

    public static let openNewRequest = "Open the new request"

    public static func cancelledTold(coachFirst: String) -> String {
        "Cancelled. \(coachFirst) is told."
    }

    public static func offLine(name: String, noun: String, what: String, back: String) -> String {
        "\(name) is off this \(noun) because the new \(what) didn’t work. \(back)"
    }

    public static func acceptedLine(noun: String, day: MoveDate) -> String {
        let span = MoveWhen.headline(time: MoveWhen.dayRange(start: day.new.startsAt, end: day.new.endsAt, timeZone: day.timezone), place: day.newPlace ?? day.new.place, changes: day.changes)
        return "You accepted. The \(noun) is now \(span)."
    }

    public static func firstName(_ name: String) -> String {
        BookingReschedule.coachFirst(name)
    }
}
