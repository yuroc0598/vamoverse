import Foundation

public struct InviteCardDay: Decodable, Sendable, Equatable {
    public let date: String
    public let label: String

    private enum Keys: String, CodingKey { case date, label }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        date = (try? c.decodeIfPresent(String.self, forKey: .date)) ?? ""
        label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? ""
    }
}

public struct InviteCardPlayer: Decodable, Sendable, Equatable {
    public let playerId: String
    public let name: String?

    private enum Keys: String, CodingKey { case playerId, name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        playerId = try c.decode(String.self, forKey: .playerId)
        name = try? c.decodeIfPresent(String.self, forKey: .name)
    }
}

public struct InviteCard: Decodable, Sendable, Equatable {
    public let inviteId: String
    public let kind: String
    public let title: String
    public let startsAt: Date?
    public let endsAt: Date?
    public let timezone: String
    public let place: String?
    public let priceCents: Int
    public let invitedBy: String
    public let forPlayer: InviteCardPlayer?
    public let answerBy: Date?
    public let state: String
    public let endReason: String?
    public let allowed: [String]
    public let bookingId: String?
    public let registrationId: String?
    public let days: [InviteCardDay]

    private enum Keys: String, CodingKey {
        case inviteId, kind, title, startsAt, endsAt, timezone, place, priceCents, invitedBy, forPlayer,
             answerBy, state, endReason, allowed, bookingId, registrationId, days
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        inviteId = try c.decode(String.self, forKey: .inviteId)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? ""
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
        startsAt = try? c.decodeIfPresent(Date.self, forKey: .startsAt)
        endsAt = try? c.decodeIfPresent(Date.self, forKey: .endsAt)
        timezone = (try? c.decodeIfPresent(String.self, forKey: .timezone)) ?? ""
        place = try? c.decodeIfPresent(String.self, forKey: .place)
        priceCents = (try? c.decodeIfPresent(Int.self, forKey: .priceCents)) ?? 0
        invitedBy = (try? c.decodeIfPresent(String.self, forKey: .invitedBy)) ?? ""
        forPlayer = try? c.decodeIfPresent(InviteCardPlayer.self, forKey: .forPlayer)
        answerBy = try? c.decodeIfPresent(Date.self, forKey: .answerBy)
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? ""
        endReason = try? c.decodeIfPresent(String.self, forKey: .endReason)
        allowed = (try? c.decodeIfPresent([String].self, forKey: .allowed)) ?? []
        bookingId = try? c.decodeIfPresent(String.self, forKey: .bookingId)
        registrationId = try? c.decodeIfPresent(String.self, forKey: .registrationId)
        days = (try? c.decodeIfPresent([InviteCardDay].self, forKey: .days)) ?? []
    }
}

public enum InviteCardShown {
    public enum Side: Sendable, Equatable {
        case invited
        case inviter
    }

    public struct Button: Sendable, Equatable {
        public let id: String
        public let label: String
        public let style: String
        public init(id: String, label: String, style: String) { self.id = id; self.label = label; self.style = style }
    }

    public struct Shown: Sendable, Equatable {
        public let band: String
        public let kindLabel: String
        public let title: String
        public let dateLine: String
        public let place: String?
        public let price: String
        public let answer: String?
        public let answerSecond: String?
        public let answerTone: String?
        public let buttons: [Button]
        public init(band: String, kindLabel: String, title: String, dateLine: String, place: String?, price: String, answer: String?, answerSecond: String?, answerTone: String?, buttons: [Button]) {
            self.band = band
            self.kindLabel = kindLabel
            self.title = title
            self.dateLine = dateLine
            self.place = place
            self.price = price
            self.answer = answer
            self.answerSecond = answerSecond
            self.answerTone = answerTone
            self.buttons = buttons
        }
    }

    public static func side(card: InviteCard, viewerIsCoach: Bool) -> Side {
        let canCancel = card.allowed.contains("cancel")
        let canRespond = card.allowed.contains("accept") || card.allowed.contains("decline") || card.allowed.contains("sign_up")
        if canCancel, !canRespond { return .inviter }
        if canRespond { return .invited }
        return viewerIsCoach ? .inviter : .invited
    }

    public static func zone(card: InviteCard, fallback: TimeZone) -> TimeZone {
        if !card.timezone.isEmpty, let zone = TimeZone(identifier: card.timezone) { return zone }
        return fallback
    }

    public static func shown(card: InviteCard, viewerIsCoach: Bool, otherName: String?, fallbackZone: TimeZone) -> Shown {
        let view = side(card: card, viewerIsCoach: viewerIsCoach)
        let zone = zone(card: card, fallback: fallbackZone)
        let coach = InviteCardFormat.first(card.invitedBy)
        let child = card.forPlayer.flatMap { $0.name.map(InviteCardFormat.first) }
        let parent = InviteCardFormat.first(otherName ?? "")
        let waiter = parent.isEmpty ? (child ?? "") : parent
        let band = view == .inviter ? "You sent an invitation" : "\(coach.isEmpty ? "Your coach" : coach) invites you"
        let title = child.map { "\(card.title) · \($0)" } ?? card.title
        let kindLabel = InviteCardFormat.kindLabel(kind: card.kind)
        let dateLine = InviteCardFormat.dateLine(card: card, timeZone: zone)
        let price = InviteCardFormat.price(cents: card.priceCents)
        let deadline = card.answerBy.map { "Answer by \(InviteCardFormat.dayTime($0, timeZone: zone))." }

        switch card.state {
        case "waiting":
            if view == .inviter {
                let answer = waiter.isEmpty ? "Waiting for an answer" : "Waiting for \(waiter)"
                let camp = card.kind == "camp" || card.kind == "tournament"
                let buttons = camp ? [Button(id: "view", label: "View invite", style: "primary")] : [Button(id: "cancel", label: "Cancel invite", style: "danger")]
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                             answer: answer, answerSecond: deadline, answerTone: "wait", buttons: buttons)
            }
            if card.kind == "camp" || card.kind == "tournament" {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                             answer: "Your answer is needed", answerSecond: deadline, answerTone: nil,
                             buttons: [Button(id: "view", label: "View invite", style: "primary")])
            }
            var buttons: [Button] = []
            if card.allowed.contains("accept") { buttons.append(Button(id: "accept", label: "Accept", style: "primary")) }
            if card.allowed.contains("decline") { buttons.append(Button(id: "decline", label: "Decline", style: "outline")) }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                         answer: "Your answer is needed", answerSecond: deadline, answerTone: nil, buttons: buttons)
        case "accepted":
            if view == .inviter {
                let name = waiter.isEmpty ? "They" : waiter
                let booked = child.map { "\($0) is booked." } ?? "\(name) is booked."
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                             answer: "\(name) accepted", answerSecond: booked, answerTone: "yes", buttons: [])
            }
            if let child {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                             answer: "You accepted", answerSecond: "\(child) is booked.", answerTone: "yes", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                         answer: "You accepted", answerSecond: "You’re booked.", answerTone: "yes", buttons: [])
        case "declined":
            if view == .inviter {
                let name = waiter.isEmpty ? "They" : waiter
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                             answer: "\(name) declined", answerSecond: "Nothing was booked or charged.", answerTone: "no", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                         answer: "You declined", answerSecond: "Nothing was booked or charged.", answerTone: "no", buttons: [])
        case "expired":
            if card.endReason != nil {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                             answer: "This invite is no longer available", answerSecond: "Nothing was booked or charged.", answerTone: "off", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                         answer: "No answer in time", answerSecond: "The invite ended. Nothing was booked or charged.", answerTone: "off", buttons: [])
        case "cancelled":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                             answer: "You cancelled this invite", answerSecond: "Nothing was booked or charged.", answerTone: "off", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                         answer: "\(coach.isEmpty ? "Your coach" : coach) cancelled this invite", answerSecond: "Nothing was booked or charged.", answerTone: "off", buttons: [])
        case "event_cancelled":
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: "", place: nil, price: "",
                         answer: "\(card.title) was cancelled.", answerSecond: "No days remain.", answerTone: "off", buttons: [])
        default:
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, price: price,
                         answer: "This invite is no longer available", answerSecond: "Nothing was booked or charged.", answerTone: "off", buttons: [])
        }
    }

    public struct DeclineQuestion: Sendable, Equatable {
        public let title: String
        public let detail: String
        public let told: String
    }

    public static func declineQuestion(card: InviteCard, fallbackZone: TimeZone) -> DeclineQuestion {
        let zone = zone(card: card, fallback: fallbackZone)
        let child = card.forPlayer.flatMap { $0.name.map(InviteCardFormat.first) }
        let title = child.map { "Decline \($0)’s invite?" } ?? "Decline this invite?"
        let detail = "\(card.title) · \(InviteCardFormat.shortSpan(card: card, timeZone: zone))"
        let coach = InviteCardFormat.first(card.invitedBy)
        let told: String
        if card.kind == "group" {
            told = "\(coach) is told, and someone else can have the spot. Nothing is charged."
        } else {
            told = "\(coach) is told. Nothing is charged."
        }
        return DeclineQuestion(title: title, detail: detail, told: told)
    }

    public struct CancelQuestion: Sendable, Equatable {
        public let title: String
        public let detail: String
    }

    public static func cancelQuestion(card: InviteCard, otherName: String?, fallbackZone: TimeZone) -> CancelQuestion {
        let zone = zone(card: card, fallback: fallbackZone)
        let child = card.forPlayer.flatMap { $0.name.map(InviteCardFormat.first) }
        let parent = InviteCardFormat.first(otherName ?? "")
        let invitee = child ?? parent
        let holder = parent.isEmpty ? (child ?? "") : parent
        let span = InviteCardFormat.shortSpan(card: card, timeZone: zone)
        return CancelQuestion(
            title: "Cancel the invite to \(invitee.isEmpty ? "them" : invitee)?",
            detail: "\(card.title), \(span). \(holder.isEmpty ? "They haven’t accepted" : "\(holder) hasn’t accepted"), so nothing was paid. \(holder.isEmpty ? "They are" : "\(holder) is") told."
        )
    }

    public static func cancelRaceCopy(freshState: String?, waiter: String, serverMessage: String) -> String {
        if freshState == "accepted" {
            return "\(waiter.isEmpty ? "They" : waiter) just accepted. The invite wasn’t cancelled."
        }
        return serverMessage
    }

    public enum AcceptFail: Sendable, Equatable {
        case bookingPage
        case filledSheet
        case notice
    }

    public enum AcceptWay: Sendable, Equatable {
        case free
        case paySheet
        case bookingPage
    }

    public static func acceptWay(priceCents: Int, dates: Int) -> AcceptWay {
        guard priceCents > 0 else { return .free }
        return dates > 1 ? .bookingPage : .paySheet
    }

    public static func acceptFail(_ error: APIError) -> AcceptFail {
        if error.reason == "method_required" { return .bookingPage }
        if error.reason == "session_full" { return .filledSheet }
        return .notice
    }
}

public enum InviteCardFormat {
    public static func first(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    public static func kindLabel(kind: String) -> String {
        switch kind {
        case "lesson": return "Private"
        case "group": return "Group lesson"
        case "hitting": return "Hitting"
        case "camp": return "Camp"
        case "tournament": return "Tournament"
        default: return ""
        }
    }

    public static func sessionNoun(kind: String) -> String {
        switch kind {
        case "group": return "class"
        case "hitting": return "hitting session"
        case "camp": return "camp"
        case "tournament": return "tournament"
        default: return "lesson"
        }
    }

    public static func price(cents: Int) -> String {
        if cents <= 0 { return "" }
        if cents % 100 == 0 { return "$\(cents / 100)" }
        return String(format: "$%.2f", Double(cents) / 100)
    }

    public static func dateLine(card: InviteCard, timeZone: TimeZone) -> String {
        guard let start = card.startsAt, let end = card.endsAt else { return "" }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        if start == end {
            return "\(day(start, timeZone: timeZone)) · \(hour(start, timeZone: timeZone))"
        }
        if calendar.isDate(start, inSameDayAs: end) {
            return "\(day(start, timeZone: timeZone)) · \(range(start: start, end: end, timeZone: timeZone))"
        }
        return "\(daySpan(start: start, end: end, timeZone: timeZone)) · \(range(start: start, end: end, timeZone: timeZone))"
    }

    public static func shortSpan(card: InviteCard, timeZone: TimeZone) -> String {
        dateLine(card: card, timeZone: timeZone)
    }

    public static func day(_ date: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let locale = Locale(identifier: "en_US")
        let weekday = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).weekday(.abbreviated).format(date)
        let rest = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).month(.abbreviated).day().format(date)
        return "\(weekday), \(rest)"
    }

    public static func daySpan(start: Date, end: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let locale = Locale(identifier: "en_US")
        let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone)
        let month = style.month(.abbreviated).format(start)
        let first = style.day().format(start)
        let last = style.day().format(end)
        if style.month(.abbreviated).format(start) == style.month(.abbreviated).format(end) {
            return "\(month) \(first)–\(last)"
        }
        return "\(month) \(first)–\(style.month(.abbreviated).format(end)) \(last)"
    }

    public static func range(start: Date, end: Date, timeZone: TimeZone) -> String {
        let first = hour(start, timeZone: timeZone)
        let last = hour(end, timeZone: timeZone, closing: true)
        let firstParts = first.split(separator: " ")
        let lastParts = last.split(separator: " ")
        if firstParts.count == 2, lastParts.count == 2, firstParts[1] == lastParts[1] {
            return "\(firstParts[0])–\(last)"
        }
        return "\(first)–\(last)"
    }

    public static func hour(_ date: Date, timeZone: TimeZone, closing: Bool = false) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let hour = calendar.component(.hour, from: date)
        let minute = calendar.component(.minute, from: date)
        if closing, hour == 12, minute == 0 { return "noon" }
        if hour == 0, minute == 0 { return "midnight" }
        let locale = Locale(identifier: "en_US")
        let style: Date.FormatStyle
        if minute == 0 {
            style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).hour(.defaultDigits(amPM: .abbreviated))
        } else {
            style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).hour(.defaultDigits(amPM: .abbreviated)).minute()
        }
        return style.format(date).replacingOccurrences(of: " ", with: " ").replacingOccurrences(of: " ", with: " ")
    }

    public static func dayTime(_ date: Date, timeZone: TimeZone) -> String {
        "\(day(date, timeZone: timeZone)) at \(hour(date, timeZone: timeZone))"
    }
}
