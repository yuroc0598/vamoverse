import Foundation

public enum LessonCardShown {
    public enum Side: String, Sendable { case coach, family }

    public struct Button: Sendable, Equatable {
        public let id: String
        public let label: String
        public let style: String
        public init(id: String, label: String, style: String) {
            self.id = id; self.label = label; self.style = style
        }
    }

    public struct Shown: Sendable, Equatable {
        public let side: Side
        public let band: String
        public let title: String
        public let length: String
        public let level: String?
        public let price: String
        public let note: String?
        public let answer: String?
        public let answerSecond: String?
        public let answerTone: String?
        public let buttons: [Button]
        public init(side: Side, band: String, title: String, length: String, level: String?, price: String, note: String?, answer: String?, answerSecond: String?, answerTone: String?, buttons: [Button]) {
            self.side = side; self.band = band; self.title = title; self.length = length
            self.level = level; self.price = price; self.note = note
            self.answer = answer; self.answerSecond = answerSecond; self.answerTone = answerTone
            self.buttons = buttons
        }
    }

    public struct Question: Sendable, Equatable {
        public let title: String
        public let detail: String
        public let options: [Button]
        public init(title: String, detail: String, options: [Button]) {
            self.title = title; self.detail = detail; self.options = options
        }
    }

    static func askerFirst(_ card: LessonCard) -> String {
        if let name = card.askedBy?.name { return JoinCardFormat.first(name) }
        return JoinCardFormat.first(card.player.name)
    }

    static func playerFirst(_ card: LessonCard) -> String {
        if let child = card.player.forChild { return JoinCardFormat.first(child) }
        return JoinCardFormat.first(card.player.name)
    }

    static func isHitting(_ card: LessonCard) -> Bool { card.kind == "hitting" }

    static func levelLine(_ card: LessonCard) -> String? {
        if let child = card.player.forChild {
            guard let level = card.player.level, !level.isEmpty else { return JoinCardFormat.first(child) }
            return "\(JoinCardFormat.first(child)) · \(level)"
        }
        guard let level = card.player.level, !level.isEmpty else { return nil }
        return level
    }

    public static func shown(card: LessonCard, viewerIsCoach: Bool, timeZone: TimeZone) -> Shown {
        let hitting = isHitting(card)
        let title = hitting ? "Paid hitting" : "Private lesson"
        let price = JoinCardFormat.money(cents: card.priceCents)
        let level = levelLine(card)
        if viewerIsCoach {
            return coachShown(card: card, title: title, price: price, level: level, timeZone: timeZone)
        }
        return familyShown(card: card, title: title, price: price, level: level, timeZone: timeZone)
    }

    static func state(card: LessonCard) -> String {
        guard card.state == "booked" else { return card.state }
        return card.answeredBy == "booking" ? "accepted" : "invited"
    }

    static func coachShown(card: LessonCard, title: String, price: String, level: String?, timeZone: TimeZone) -> Shown {
        let asker = askerFirst(card)
        let player = playerFirst(card)
        let bandText = card.kind == "hitting" ? "\(asker) asks to hit" : "\(asker) asks for a private lesson"
        let length = "\(card.lengthMinutes) min · you pick the time"
        let allowed = card.allowed
        var buttons: [Button] = []
        if allowed.contains("pick_time") { buttons.append(Button(id: "pick", label: "Pick a time", style: "primary")) }
        if allowed.contains("add_to_waitlist") { buttons.append(Button(id: "waitlist", label: "Add to waitlist", style: "outline")) }
        if allowed.contains("decline") { buttons.append(Button(id: "decline", label: "Decline", style: "outline")) }
        if allowed.contains("remove") { buttons.append(Button(id: "remove", label: "Remove from waitlist", style: "outline")) }
        switch state(card: card) {
        case "open":
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: nil, answerSecond: nil, answerTone: nil, buttons: buttons)
        case "waitlisted":
            let pos = card.position.map { " #\($0)" } ?? ""
            let note = "\(player) is\(pos) on your waitlist."
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: note, answer: nil, answerSecond: nil, answerTone: nil, buttons: buttons)
        case "invited", "answered":
            if let invite = card.invite {
                let day = LessonCardFormat.inviteDay(startsAt: invite.startsAt, endsAt: invite.endsAt, timeZone: LessonCardFormat.zone(id: invite.timezone, fallback: timeZone))
                if asker == player {
                    return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You sent \(asker) an invite for \(day).", answerSecond: nil, answerTone: "yes", buttons: [])
                }
                return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You sent \(asker) an invite for \(player): \(day).", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            if let booking = card.answeredBooking {
                let day = LessonCardFormat.inviteDay(startsAt: booking.startsAt, endsAt: booking.endsAt, timeZone: LessonCardFormat.zone(id: booking.timezone, fallback: timeZone))
                return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(player) is booked for \(day).", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You sent \(asker) an invite.", answerSecond: nil, answerTone: "yes", buttons: [])
        case "accepted":
            if let booking = card.answeredBooking {
                let day = LessonCardFormat.inviteDay(startsAt: booking.startsAt, endsAt: booking.endsAt, timeZone: LessonCardFormat.zone(id: booking.timezone, fallback: timeZone))
                return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(player) is booked for \(day).", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(player) is booked.", answerSecond: nil, answerTone: "yes", buttons: [])
        case "declined":
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You declined. \(asker) was told.", answerSecond: nil, answerTone: "no", buttons: [])
        case "removed":
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You took \(player) off the waitlist. \(asker) was told.", answerSecond: nil, answerTone: "off", buttons: [])
        case "withdrawn":
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(asker) took this request back.", answerSecond: nil, answerTone: "off", buttons: [])
        default:
            if card.state == "expired" {
                return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "This request expired. Nothing was booked or charged.", answerSecond: nil, answerTone: "off", buttons: [])
            }
            if card.endReason == "blocked" {
                return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "This request is closed. Nothing was booked.", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(side: .coach, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "This request ended.", answerSecond: nil, answerTone: "off", buttons: [])
        }
    }

    static func familyShown(card: LessonCard, title: String, price: String, level: String?, timeZone: TimeZone) -> Shown {
        let coach = JoinCardFormat.first(card.coach.name)
        let child = card.player.forChild.map { JoinCardFormat.first($0) }
        let bandText = card.kind == "hitting" ? "You asked to hit" : "You asked for a private lesson"
        let length = "\(card.lengthMinutes) min · \(coach) picks the time"
        var buttons: [Button] = []
        if card.allowed.contains("take_back") { buttons.append(Button(id: "take_back", label: "Take it back", style: "outline")) }
        switch state(card: card) {
        case "open":
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "Waiting for \(coach)", answerSecond: "Nothing is booked or charged.", answerTone: "wait", buttons: buttons)
        case "waitlisted":
            let pos = card.position.map { " #\($0)" } ?? ""
            if let kid = child {
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(kid) is\(pos) on \(coach)’s waitlist", answerSecond: "When \(coach) picks a time, you get an invite.", answerTone: "wait", buttons: buttons)
            }
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You’re\(pos) on \(coach)’s waitlist", answerSecond: "When \(coach) picks a time, you get an invite.", answerTone: "wait", buttons: buttons)
        case "invited", "answered":
            if let invite = card.invite {
                let day = LessonCardFormat.inviteDay(startsAt: invite.startsAt, endsAt: invite.endsAt, timeZone: LessonCardFormat.zone(id: invite.timezone, fallback: timeZone))
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(coach) sent you an invite for \(day)", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            if let booking = card.answeredBooking {
                let day = LessonCardFormat.inviteDay(startsAt: booking.startsAt, endsAt: booking.endsAt, timeZone: LessonCardFormat.zone(id: booking.timezone, fallback: timeZone))
                if let kid = child {
                    return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(kid) is booked for \(day)", answerSecond: nil, answerTone: "yes", buttons: [])
                }
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You’re booked for \(day)", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(coach) sent you an invite", answerSecond: nil, answerTone: "yes", buttons: [])
        case "accepted":
            if let booking = card.answeredBooking {
                let day = LessonCardFormat.inviteDay(startsAt: booking.startsAt, endsAt: booking.endsAt, timeZone: LessonCardFormat.zone(id: booking.timezone, fallback: timeZone))
                if let kid = child {
                    return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(kid) is booked for \(day)", answerSecond: nil, answerTone: "yes", buttons: [])
                }
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You’re booked for \(day)", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            if let kid = child {
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(kid) is booked", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You’re booked", answerSecond: nil, answerTone: "yes", buttons: [])
        case "declined":
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(coach) declined", answerSecond: "Nothing was charged.", answerTone: "no", buttons: [])
        case "removed":
            if let kid = child {
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(coach) took \(kid) off the waitlist", answerSecond: "Nothing was charged.", answerTone: "off", buttons: [])
            }
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "\(coach) took you off the waitlist", answerSecond: "Nothing was charged.", answerTone: "off", buttons: [])
        case "withdrawn":
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "You took this request back", answerSecond: nil, answerTone: "off", buttons: [])
        default:
            if card.state == "expired" {
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "This request is closed", answerSecond: "Nothing was charged.", answerTone: "off", buttons: [])
            }
            if card.endReason == "blocked" {
                return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "This request is closed", answerSecond: "Nothing was charged.", answerTone: "off", buttons: [])
            }
            return Shown(side: .family, band: bandText, title: title, length: length, level: level, price: price, note: nil, answer: "This request is closed", answerSecond: "Nothing was charged.", answerTone: "off", buttons: [])
        }
    }

    public static func declineQuestion(card: LessonCard) -> Question {
        let asker = askerFirst(card)
        var options = [Button(id: "decline", label: "Decline", style: "danger")]
        if card.allowed.contains("add_to_waitlist") {
            options.append(Button(id: "waitlist", label: "Add to waitlist", style: "outline"))
        }
        options.append(Button(id: "back", label: "Back", style: "outline"))
        return Question(
            title: "Decline \(asker)’s request?",
            detail: "\(asker) is told. Nothing is booked or charged. To keep \(asker) in line until you have a time, add \(asker) to the waitlist instead.",
            options: options
        )
    }

    public static func removeQuestion(card: LessonCard) -> Question {
        let asker = askerFirst(card)
        let player = playerFirst(card)
        return Question(
            title: "Remove \(player) from the waitlist?",
            detail: "\(asker) is told. Nothing is booked or charged.",
            options: [Button(id: "remove", label: "Remove", style: "danger"), Button(id: "back", label: "Back", style: "outline")]
        )
    }

    public static func waitlistToast(card: LessonCard) -> String {
        let asker = askerFirst(card)
        let player = playerFirst(card)
        let pos = card.position.map { " #\($0)" } ?? ""
        if asker == player {
            return "\(player) is\(pos) on your waitlist and was told. Pick a time when you have one."
        }
        return "\(player) is\(pos) on your waitlist. \(asker) was told. Pick a time when you have one."
    }
}

public enum LessonCardFormat {
    public static func zone(id: String?, fallback: TimeZone) -> TimeZone {
        if let id, !id.isEmpty, let zone = TimeZone(identifier: id) { return zone }
        return fallback
    }

    public static func inviteDay(startsAt: Date, endsAt: Date, timeZone: TimeZone) -> String {
        let day = DateFormatter()
        day.timeZone = timeZone
        day.dateFormat = "E, MMM d"
        let range = JoinCardFormat.timeRange(startsAt: startsAt, endsAt: endsAt, timeZone: timeZone)
        return "\(day.string(from: startsAt)) · \(range)"
    }

    public static func todoLine(card: LessonCard) -> String {
        if let child = card.player.forChild {
            return "\(JoinCardFormat.first(child)) · \(card.lengthMinutes) min"
        }
        return "\(card.lengthMinutes) min"
    }

}

public enum LessonTransport {

    public static func waitlist(api: APIClient, card: LessonCard) async throws(APIError) -> LessonCard {
        try await api.run(.waitlistLessonRequest, LessonWaitlistInput(requestId: card.requestId, version: card.version), idempotencyKey: UUID().uuidString.lowercased())
    }

    public static func decline(api: APIClient, card: LessonCard) async throws(APIError) -> LessonCard {
        try await api.run(.declineLessonRequest, LessonDeclineInput(requestId: card.requestId, version: card.version), idempotencyKey: UUID().uuidString.lowercased())
    }

    public static func remove(api: APIClient, card: LessonCard) async throws(APIError) -> LessonCard {
        try await api.run(.removeLessonRequest, LessonRemoveInput(requestId: card.requestId, version: card.version), idempotencyKey: UUID().uuidString.lowercased())
    }

    public static func takeBack(api: APIClient, card: LessonCard) async throws(APIError) -> LessonCard {
        try await api.run(.takeBackLessonRequest, LessonTakeBackInput(requestId: card.requestId, version: card.version), idempotencyKey: UUID().uuidString.lowercased())
    }
}
