import Foundation

public enum MoveCardShown {
    public struct Button: Sendable, Equatable {
        public let id: String
        public let label: String
        public let style: String

        public init(id: String, label: String, style: String) {
            self.id = id
            self.label = label
            self.style = style
        }
    }

    public struct Shown: Sendable, Equatable {
        public let band: String
        public let tone: String
        public let title: String
        public let subtitle: String?
        public let sessionKind: String
        public let answer: String?
        public let answerTone: String?
        public let buttons: [Button]
        public let multiDatesLine: String?
        public let terms: String?
        public let termsTail: String?
        public let coachChoice: Bool

        public init(band: String, tone: String, title: String, subtitle: String?, sessionKind: String, answer: String?, answerTone: String?, buttons: [Button], multiDatesLine: String?, terms: String?, termsTail: String?, coachChoice: Bool) {
            self.band = band
            self.tone = tone
            self.title = title
            self.subtitle = subtitle
            self.sessionKind = sessionKind
            self.answer = answer
            self.answerTone = answerTone
            self.buttons = buttons
            self.multiDatesLine = multiDatesLine
            self.terms = terms
            self.termsTail = termsTail
            self.coachChoice = coachChoice
        }
    }

    public enum Perspective: Sendable, Equatable {
        case asker
        case coach
        case family
    }

    public static func perspective(card: MoveCard, viewerIsCoach: Bool, openMine: Bool) -> Perspective {
        if card.allowed.contains("retract") || card.allowed.contains("change") || card.allowed.contains("move_now") {
            return .asker
        }
        if card.allowed.contains("answer") || card.allowed.contains("ok") || card.allowed.contains("cant_make_it") {
            return card.askedBy == "player" ? .coach : .family
        }
        let coachSide = viewerIsCoach || card.players.contains(where: { $0.family != nil })
        if card.state == "open" {
            if openMine { return .asker }
            if coachSide { return card.askedBy == "coach" ? .asker : .coach }
            return .family
        }
        if coachSide {
            return card.askedBy == "coach" ? .asker : .coach
        }
        return .family
    }

    public static func zone(card: MoveCard, fallback: TimeZone) -> TimeZone {
        if let name = card.dates.first?.timezone, let zone = TimeZone(identifier: name) { return zone }
        return fallback
    }

    public static func chatTitle(card: MoveCard, view: Perspective, inClassChat: Bool) -> String {
        let kind = card.dates.first?.kind ?? ""
        let noun = MoveCardFormat.noun(kind: kind)
        let dateTitle = card.dates.first?.title ?? ""
        if inClassChat, view == .asker || view == .coach {
            return dateTitle.isEmpty ? MoveCardFormat.capitalized(noun) : dateTitle
        }
        if card.dates.count > 1 {
            return MoveCardFormat.capitalized(noun)
        }
        var names = card.players.map { MoveCardFormat.first($0.name) }.filter { $0 != "They" }
        if card.state == "applied", view == .family {
            let stay = card.players.filter { $0.answer == "yes" || $0.answer == "seen" }
            let off = card.players.filter { $0.answer == "no" }
            if !stay.isEmpty {
                names = stay.map { MoveCardFormat.first($0.name) }.filter { $0 != "They" }
            } else if !off.isEmpty {
                names = off.map { MoveCardFormat.first($0.name) }.filter { $0 != "They" }
            }
        }
        if names.isEmpty {
            return dateTitle.isEmpty ? MoveCardFormat.capitalized(noun) : dateTitle
        }
        if names.count == 1, kind == "group" {
            return "\(names[0])’s \(dateTitle.isEmpty ? noun : dateTitle)"
        }
        return "\(andList(names))’s \(noun)"
    }

    public static func shown(card: MoveCard, otherName: String?, inClassChat: Bool, viewerIsCoach: Bool, openMine: Bool, now: Date, fallbackZone: TimeZone) -> Shown {
        let zone = zone(card: card, fallback: fallbackZone)
        let view = perspective(card: card, viewerIsCoach: viewerIsCoach, openMine: openMine)
        let what = MoveCardFormat.what(card: card)
        let askerFirst = MoveCardFormat.first(card.askedByName)
        let asker = view == .asker ? "You" : askerFirst
        let kind = card.dates.first?.kind ?? ""
        let noun = MoveCardFormat.noun(kind: kind)
        let own = ownNoun(card: card)
        let movesNoun = card.kind == "class" ? own : kind == "group" ? "class" : noun
        let title = title(card: card, noun: noun)
        let canAnswer = card.allowed.contains("answer") || card.players.contains { $0.allowed.contains("answer") }
        let canConfirm = card.allowed.contains("ok") || card.players.contains { $0.allowed.contains("ok") }
        let termsTail = termsTailLine(card: card, now: now, timeZone: zone)
        let terms = canAnswer ? termsLine(card: card, now: now, timeZone: zone) : nil
        let multi = ["open", "applied"].contains(card.state) && card.movedDates.count > 1 ? multiDatesLine(card: card, timeZone: zone) : nil
        let viewLabel = "View \(own)"
        let viewButton = Button(id: "view", label: viewLabel, style: "primary")
        let pending = card.players.filter { ($0.answer ?? "pending") == "pending" }
        let yes = card.players.filter { $0.answer == "yes" }
        let no = card.players.filter { $0.answer == "no" }
        let seen = card.players.filter { $0.answer == "seen" }
        let firsts = { (players: [MovePlayer]) in players.map { MoveCardFormat.first($0.name) } }

        if card.state == "replaced" {
            return Shown(band: "Replaced by a newer change", tone: "off", title: title.text, subtitle: title.sub,
                         sessionKind: kind, answer: "Replaced by a newer request.", answerTone: "off",
                         buttons: [], multiDatesLine: nil, terms: nil, termsTail: termsTail, coachChoice: false)
        }

        if card.state == "applied" {
            if canConfirm {
                let keepers = firsts(card.players.filter { $0.allowed.contains("ok") })
                let who = keepers.isEmpty ? MoveCardFormat.first(card.players.first?.name) : andList(keepers)
                let spots = keepers.count > 1 || card.dates.count > 1 ? "spots" : "spot"
                let band = view == .asker ? "You changed the \(what)" : "\(asker) changed the \(what)"
                return Shown(band: band, tone: "done", title: title.text, subtitle: title.sub,
                             sessionKind: kind,
                             answer: "\(who) \(keepers.count > 1 ? "keep" : "keeps") the \(spots). If the new \(what) doesn’t work, cancelling is free until it starts.",
                             answerTone: nil,
                             buttons: [Button(id: "ok", label: "OK", style: "primary"), Button(id: "cant_make_it", label: "Can’t make it", style: "secondary")],
                             multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
            }
            if card.appliedBy == "move_now", view == .asker {
                return Shown(band: "You changed the \(what)", tone: "done", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "Moved from \(oldSpan(card: card, timeZone: zone)). Everyone was told.",
                             answerTone: "yes",
                             buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
            }
            if card.appliedBy == "move_now", view == .family, no.isEmpty || no.count < card.players.count {
                let moved = "\(askerFirst) moved this \(own) from \(oldSpan(card: card, timeZone: zone))."
                let said = saidBefore(players: card.players, yes: firsts(yes), no: firsts(no))
                return Shown(band: "\(asker) changed the \(what)", tone: "done", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: said.map { "\($0). \(moved)" } ?? moved,
                             answerTone: said != nil && yes.isEmpty ? "off" : "yes",
                             buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
            }
            if card.askedBy == "player" {
                let peer = (otherName ?? "").isEmpty ? nil : otherName
                let coach = view == .coach ? "You" : (peer.map { MoveCardFormat.first($0) } ?? "The coach")
                return Shown(band: "The \(what) changed", tone: "done", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "\(coach) accepted. Now \(newSpan(card: card, timeZone: zone)).",
                             answerTone: "yes",
                             buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
            }
            if view == .asker || view == .coach {
                let text = "Now \(newSpan(card: card, timeZone: zone))." + offSuffix(names: firsts(no), noun: movesNoun, verb: "came", prefix: " ")
                return Shown(band: "The \(what) changed", tone: "done", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: text, answerTone: "yes",
                             buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
            }
            if !yes.isEmpty || !seen.isEmpty {
                let second = card.kind == "class" ? "The \(own) is now \(newSpan(card: card, timeZone: zone))." : "Now \(newSpan(card: card, timeZone: zone))."
                return Shown(band: "The \(what) changed", tone: "done", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "You accepted. \(second)",
                             answerTone: "yes", buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
            }
            if !no.isEmpty {
                let off = offSuffix(names: firsts(no), noun: movesNoun, verb: "are", prefix: " ")
                return Shown(band: "The \(what) changed", tone: "done", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "You declined.\(off)", answerTone: "no",
                             buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
            }
            return Shown(band: "The \(what) changed", tone: "done", title: title.text, subtitle: title.sub,
                         sessionKind: kind, answer: "Now \(newSpan(card: card, timeZone: zone)).",
                         answerTone: "yes", buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
        }

        if card.state == "ended" {
            let band = what == "time and place" ? "The time and place stay the same" : "The \(what) stays the same"
            let ender = card.endedBy.map { $0.isYou ? "You" : MoveCardFormat.first($0.name) }
            switch card.endReason {
            case "kept":
                return Shown(band: band, tone: "off", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "\(ender ?? asker) kept \(oldRange(card: card, timeZone: zone)).",
                             answerTone: "off", buttons: [viewButton], multiDatesLine: nil, terms: nil, termsTail: termsTail, coachChoice: false)
            case "expired":
                return Shown(band: band, tone: "off", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "No answer in time. It stays at \(oldAt(card: card, timeZone: zone)).",
                             answerTone: "off", buttons: [viewButton], multiDatesLine: nil, terms: nil, termsTail: termsTail, coachChoice: false)
            case "declined":
                if card.kind == "class" {
                    return Shown(band: band, tone: "off", title: title.text, subtitle: title.sub,
                                 sessionKind: kind,
                                 answer: "No one could make the new \(what). The \(movesNoun) stays at \(oldAt(card: card, timeZone: zone)).",
                                 answerTone: "off", buttons: [viewButton], multiDatesLine: nil, terms: nil, termsTail: termsTail, coachChoice: false)
                }
                let cancelled = card.movedDates.isEmpty && card.dates.first?.state == "cancelled"
                let tail = cancelled ? "The lesson is cancelled." : "It stays at \(oldAt(card: card, timeZone: zone))."
                return Shown(band: cancelled ? "The lesson is cancelled" : band, tone: "off", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "\(ender ?? asker) declined. \(tail)",
                             answerTone: "no", buttons: [viewButton], multiDatesLine: nil, terms: nil, termsTail: termsTail, coachChoice: false)
            case "cancelled":
                let tail = "This \(own) was cancelled. Nothing changed."
                return Shown(band: band, tone: "off", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: tail,
                             answerTone: "off", buttons: [viewButton], multiDatesLine: nil, terms: nil, termsTail: termsTail, coachChoice: false)
            default:
                return Shown(band: band, tone: "off", title: title.text, subtitle: title.sub,
                             sessionKind: kind, answer: "This request ended.",
                             answerTone: "off", buttons: [viewButton], multiDatesLine: nil, terms: nil, termsTail: termsTail, coachChoice: false)
            }
        }

        if canAnswer {
            let band = "\(asker) asks to change the \(what)"
            let buttons: [Button]
            if view == .coach {
                buttons = [Button(id: "accept", label: "Accept change", style: "primary"), Button(id: "decline", label: "Decline", style: "secondary")]
            } else if card.dates.count > 1 {
                buttons = [Button(id: "review", label: "Review \(card.dates.count) dates", style: "primary")]
            } else if pending.count > 1 {
                buttons = [Button(id: "answer_each", label: "Answer for each child", style: "primary")]
            } else {
                buttons = [Button(id: "accept", label: "Accept change", style: "primary"), Button(id: "decline", label: "Decline", style: "secondary")]
            }
            return Shown(band: band, tone: "wait", title: title.text, subtitle: title.sub,
                         sessionKind: kind, answer: nil, answerTone: nil,
                         buttons: buttons, multiDatesLine: multi, terms: terms, termsTail: termsTail, coachChoice: view == .coach)
        }

        if view == .asker {
            let band = "You asked to change the \(what)"
            let answer: String
            var tone = "wait"
            if card.kind == "class", inClassChat {
                answer = countsLine(counts: card.counts)
            } else if card.kind == "class", pending.isEmpty {
                let fam = MoveCardFormat.first(card.players.first?.family?.name ?? otherName)
                answer = familyOutcome(yes: firsts(yes), no: firsts(no), fam: fam, movesNoun: movesNoun)
                tone = no.isEmpty || !yes.isEmpty ? "yes" : "no"
            } else {
                let who = MoveCardFormat.first(card.players.first?.family?.name ?? otherName)
                answer = "Waiting for \(who). \(answerByLine(card: card, timeZone: zone))"
            }
            return Shown(band: band, tone: "wait", title: title.text, subtitle: title.sub,
                         sessionKind: kind, answer: answer, answerTone: tone,
                         buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
        }

        if view == .coach {
            let band = "\(asker) asks to change the \(what)"
            let answer: String
            if card.kind == "class", inClassChat {
                answer = countsLine(counts: card.counts)
            } else if !yes.isEmpty || !no.isEmpty {
                answer = "Now \(newSpan(card: card, timeZone: zone))." + offSuffix(names: firsts(no), noun: movesNoun, verb: "came", prefix: " ")
            } else {
                answer = "Waiting for \(MoveCardFormat.first(otherName)). \(answerByLine(card: card, timeZone: zone))"
            }
            return Shown(band: band, tone: "wait", title: title.text, subtitle: title.sub,
                         sessionKind: kind, answer: answer, answerTone: "wait",
                         buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
        }

        if card.kind == "class", !yes.isEmpty || !no.isEmpty {
            let band = "\(asker) asks to change the \(what)"
            let answer: String
            let tone: String
            if !yes.isEmpty, !no.isEmpty {
                answer = "You accepted for \(andList(firsts(yes))) and declined for \(andList(firsts(no))). Waiting for others."
                tone = "yes"
            } else if !no.isEmpty {
                answer = "You declined. Waiting for others."
                tone = "no"
            } else {
                answer = "You accepted. Waiting for others."
                tone = "yes"
            }
            return Shown(band: band, tone: "wait", title: title.text, subtitle: title.sub,
                         sessionKind: kind, answer: answer, answerTone: tone,
                         buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
        }

        return Shown(band: "\(asker) asks to change the \(what)", tone: "wait", title: title.text, subtitle: title.sub,
                     sessionKind: kind, answer: nil, answerTone: nil,
                     buttons: [viewButton], multiDatesLine: multi, terms: nil, termsTail: termsTail, coachChoice: false)
    }

    public static func ownNoun(card: MoveCard) -> String {
        switch (card.kind, card.dates.first?.kind ?? "") {
        case ("class", "camp"): "camp day"
        case ("class", "tournament"): "tournament"
        case ("class", _): "class"
        case (_, "hitting"): "session"
        default: "lesson"
        }
    }

    public static func target(card: MoveCard) -> AppLink? {
        let bookings = card.dates.flatMap(\.bookings)
        if let id = bookings.compactMap(\.bookingId).first { return .booking(id: id, token: nil) }
        if let id = card.dates.first?.sessionId { return .session(id: id) }
        if let id = bookings.compactMap(\.registrationId).first, !card.players.contains(where: { $0.family != nil }) {
            return .registration(id: id, token: nil)
        }
        return card.dates.first?.dayId.map { .manageSession(id: $0) }
    }

    private static func title(card: MoveCard, noun: String) -> (text: String, sub: String?) {
        let names = card.players.map { MoveCardFormat.first($0.name) }.filter { $0 != "They" }
        let dateTitle = card.dates.first?.title ?? ""
        let head = dateTitle.isEmpty ? MoveCardFormat.capitalized(noun) : dateTitle
        if names.isEmpty { return (head, nil) }
        return (head, "for \(andList(names))")
    }

    private static func familyOutcome(yes: [String], no: [String], fam: String, movesNoun: String) -> String {
        if !yes.isEmpty, !no.isEmpty {
            return "\(fam) accepted for \(andList(yes)) and declined for \(andList(no))."
        }
        if !no.isEmpty {
            return "\(fam) declined. If the \(movesNoun) moves, \(andList(no)) \(no.count > 1 ? "come" : "comes") off."
        }
        return "\(fam) accepted. The \(movesNoun) moves once everyone has answered."
    }

    private static func saidBefore(players: [MovePlayer], yes: [String], no: [String]) -> String? {
        if !players.isEmpty, players.allSatisfy({ $0.answer == "cant" }) { return "You cancelled" }
        guard !yes.isEmpty, yes.count + no.count == players.count else { return nil }
        return no.isEmpty ? "You accepted" : "You accepted for \(andList(yes)) and declined for \(andList(no))"
    }

    private static func offSuffix(names: [String], noun: String, verb: String, prefix: String) -> String {
        guard !names.isEmpty else { return "" }
        if verb == "came" { return "\(prefix)\(andList(names)) came off." }
        return "\(prefix)\(andList(names)) \(names.count > 1 ? "are" : "is") off this \(noun)."
    }

    private static func countsLine(counts: MoveCounts) -> String {
        var text = "\(counts.accepted) of \(counts.total) accepted."
        if counts.declined > 0, counts.pending > 0 {
            text += " \(counts.declined) declined · \(counts.pending) to answer"
        } else if counts.declined > 0 {
            text += " \(counts.declined) declined"
        } else if counts.pending > 0 {
            text += " \(counts.pending) to answer"
        }
        return text
    }

    private static func answerByLine(card: MoveCard, timeZone: TimeZone) -> String {
        "Answer by \(MoveCardFormat.atForm(card.answerBy, timeZone: timeZone))."
    }

    private static func termsLine(card: MoveCard, now: Date, timeZone: TimeZone) -> String? {
        if card.dates.count == 1,
           let booking = card.dates.first?.bookings.first,
           booking.ifMoves.chargeAt != nil || booking.ifMoves.chargedAtOnce,
           let short = booking.ifAccepts?.short {
            return short
        }
        guard let tail = termsTailLine(card: card, now: now, timeZone: timeZone) else { return nil }
        if card.kind == "class" {
            return "If the \(ownNoun(card: card)) moves: \(tail)"
        }
        return "If you accept: \(tail)"
    }

    private static func termsTailLine(card: MoveCard, now: Date, timeZone: TimeZone) -> String? {
        guard let until = card.dates.first?.bookings.first?.ifMoves.freeCancelUntil else { return nil }
        guard until > now else { return "too late to cancel for free." }
        let when = MoveCardFormat.termsDay(until, now: now, timeZone: timeZone)
        return "free to cancel until \(when)."
    }

    public static func multiDatesLine(card: MoveCard, timeZone: TimeZone) -> String? {
        let rest = card.movedDates.dropFirst().map { MoveCardFormat.shortDay($0.new.startsAt, timeZone: timeZone) }
        guard !rest.isEmpty else { return nil }
        return "Same change on \(andList(rest))"
    }

    private static func oldSpan(card: MoveCard, timeZone: TimeZone) -> String {
        guard let day = card.movedDates.first ?? card.dates.first else { return "" }
        return oldHeadline(day: day, timeZone: timeZone)
    }

    private static func newSpan(card: MoveCard, timeZone: TimeZone) -> String {
        guard let day = card.movedDates.first ?? card.dates.first else { return "" }
        return newHeadline(day: day, timeZone: timeZone)
    }

    private static func oldAt(card: MoveCard, timeZone: TimeZone) -> String {
        guard let day = card.movedDates.first ?? card.dates.first else { return "" }
        return staysHeadline(day: day, timeZone: timeZone)
    }

    private static func oldRange(card: MoveCard, timeZone: TimeZone) -> String {
        guard let day = card.movedDates.first ?? card.dates.first else { return "" }
        return oldHeadline(day: day, timeZone: timeZone)
    }

    public static func newHeadline(day: MoveDate, timeZone: TimeZone) -> String {
        headline(time: MoveCardFormat.span(day.new.startsAt, day.new.endsAt, timeZone: timeZone), place: day.newPlace ?? day.new.place, changes: day.changes)
    }

    public static func oldHeadline(day: MoveDate, timeZone: TimeZone) -> String {
        headline(time: MoveCardFormat.span(day.old.startsAt, day.old.endsAt, timeZone: timeZone), place: day.oldPlace ?? day.old.place, changes: day.changes)
    }

    public static func staysHeadline(day: MoveDate, timeZone: TimeZone) -> String {
        headline(time: MoveCardFormat.atForm(day.old.startsAt, timeZone: timeZone), place: day.oldPlace ?? day.old.place, changes: day.changes)
    }

    private static func headline(time: String, place: String?, changes: [String]) -> String {
        MoveWhen.headline(time: time, place: place, changes: changes)
    }

    public static func andList(_ names: [String]) -> String {
        switch names.count {
        case 0: return ""
        case 1: return names[0]
        case 2: return "\(names[0]) and \(names[1])"
        default: return names.dropLast().joined(separator: ", ") + " and " + names.last!
        }
    }
}

public enum MoveCardFormat {
    public static func what(card: MoveCard) -> String {
        var time = false
        var place = false
        for day in card.dates {
            if day.changes.contains("time") { time = true }
            if day.changes.contains("place") { place = true }
        }
        if time, place { return "time and place" }
        if time { return "time" }
        if place { return "place" }
        for day in card.dates {
            if day.old.startsAt != day.new.startsAt || day.old.endsAt != day.new.endsAt { return "time" }
            if day.old.place != day.new.place { return "place" }
        }
        return "time"
    }

    public static func noun(kind: String) -> String {
        switch kind {
        case "lesson", "private": return "private lesson"
        case "group": return "group lesson"
        case "hitting": return "paid hitting"
        case "camp": return "camp"
        case "tournament": return "tournament"
        default: return "lesson"
        }
    }

    public static func capitalized(_ text: String) -> String {
        guard let first = text.first else { return text }
        return String(first).uppercased() + text.dropFirst()
    }

    public static func first(_ name: String?) -> String {
        let first = (name ?? "").split(separator: " ").first.map(String.init) ?? ""
        return first.isEmpty ? "They" : first
    }

    public static func reasonIcon(key: String?) -> String {
        guard let key else { return "ellipsis" }
        switch key {
        case "court_availability": return "mappin.slash"
        case "weather": return "cloud.rain"
        case "sick": return "thermometer"
        case "injury": return "bandage"
        case "work", "school", "work_school": return "briefcase"
        case "new_time_doesnt_work": return "clock"
        case "new_place_doesnt_work": return "mappin"
        default: return "ellipsis"
        }
    }

    public static func clock(_ date: Date, timeZone: TimeZone) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.timeZone = timeZone
        let minutes = Calendar(identifier: .gregorian).component(.minute, from: date)
        fmt.dateFormat = minutes == 0 ? "h a" : "h:mm a"
        return fmt.string(from: date)
    }

    public static func range(_ start: Date, _ end: Date, timeZone: TimeZone) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.timeZone = timeZone
        let calendar = Calendar(identifier: .gregorian)
        let startMinutes = calendar.component(.minute, from: start)
        let endMinutes = calendar.component(.minute, from: end)
        fmt.dateFormat = startMinutes == 0 ? "h" : "h:mm"
        let left = fmt.string(from: start)
        fmt.dateFormat = endMinutes == 0 ? "h a" : "h:mm a"
        let right = fmt.string(from: end)
        fmt.dateFormat = "a"
        if fmt.string(from: start) == fmt.string(from: end) {
            return "\(left)–\(right)"
        }
        fmt.dateFormat = startMinutes == 0 ? "h a" : "h:mm a"
        return "\(fmt.string(from: start))–\(right)"
    }

    public static func atDay(_ date: Date, timeZone: TimeZone) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.timeZone = timeZone
        fmt.dateFormat = "EEE, MMM d"
        return fmt.string(from: date)
    }

    public static func atForm(_ date: Date, timeZone: TimeZone) -> String {
        "\(atDay(date, timeZone: timeZone)) at \(clock(date, timeZone: timeZone))"
    }

    public static func span(_ start: Date, _ end: Date, timeZone: TimeZone) -> String {
        "\(atDay(start, timeZone: timeZone)) · \(range(start, end, timeZone: timeZone))"
    }

    public static func dayRange(_ start: Date, _ end: Date, timeZone: TimeZone) -> String {
        span(start, end, timeZone: timeZone)
    }

    public static func shortDay(_ date: Date, timeZone: TimeZone) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.timeZone = timeZone
        fmt.dateFormat = "MMM d"
        return fmt.string(from: date)
    }

    public static func relativeDay(_ date: Date, now: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        if calendar.isDate(date, inSameDayAs: now) { return "today" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) { return "tomorrow" }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
        if days >= 0, days < 7 {
            let fmt = DateFormatter()
            fmt.locale = Locale(identifier: "en_US")
            fmt.timeZone = timeZone
            fmt.dateFormat = "EEE"
            return fmt.string(from: date)
        }
        return atDay(date, timeZone: timeZone)
    }

    public static func termsDay(_ date: Date, now: Date, timeZone: TimeZone) -> String {
        "\(relativeDay(date, now: now, timeZone: timeZone)) \(clock(date, timeZone: timeZone))"
    }

    public static func dueLabel(dueAt: Date, now: Date, timeZone: TimeZone) -> String {
        "Answer by \(relativeDay(dueAt, now: now, timeZone: timeZone)), \(clock(dueAt, timeZone: timeZone))"
    }

    public static func dayChanged(card: MoveCard, timeZone: TimeZone) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        for day in card.dates {
            if !calendar.isDate(day.old.startsAt, inSameDayAs: day.new.startsAt) { return true }
        }
        return false
    }

    public static func sameDay(_ first: Date, _ second: Date, timeZone: TimeZone) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar.isDate(first, inSameDayAs: second)
    }
}

public enum MoveCardStale {
    public static let changed = "The request changed. Check it again."
    public static let cancelled = "This booking was cancelled. Nothing changed."
    public static let ended = "This request was already answered or replaced."

    public static func datesLeft(_ count: Int) -> String {
        "The request changed. Review the \(count) dates that are left."
    }

    public static func copy(reason: String?, openDates: Int) -> String {
        switch reason {
        case "booking_cancelled":
            return cancelled
        case "request_ended", "request_replaced", "session_started", "already_answered":
            return ended
        case "version_changed", "players_changed", "price_changed", "time_changed", "refund_changed",
             "too_late_to_ask", "clash", "same_class_overlap":
            if openDates > 1 { return datesLeft(openDates) }
            return changed
        default:
            return changed
        }
    }

    public static func currentCard(from error: APIError) -> MoveCard? {
        guard error.status == 409 else { return nil }
        return MoveConflict.card(from: error)
    }
}
