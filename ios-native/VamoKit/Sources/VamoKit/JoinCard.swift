import Foundation

public enum JoinCardShown {
    public enum Side: String, Sendable, Equatable { case coach, family }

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
        public let side: Side
        public let band: String
        public let title: String
        public let dayTime: String?
        public let level: String?
        public let place: String?
        public let price: String
        public let spots: String?
        public let changedRows: [JoinChangedRow]
        public let note: String?
        public let answer: String?
        public let answerSecond: String?
        public let answerTone: String?
        public let buttons: [Button]
        public init(side: Side, band: String, title: String, dayTime: String?, level: String?, place: String?, price: String, spots: String?, changedRows: [JoinChangedRow], note: String?, answer: String?, answerSecond: String?, answerTone: String?, buttons: [Button]) {
            self.side = side
            self.band = band
            self.title = title
            self.dayTime = dayTime
            self.level = level
            self.place = place
            self.price = price
            self.spots = spots
            self.changedRows = changedRows
            self.note = note
            self.answer = answer
            self.answerSecond = answerSecond
            self.answerTone = answerTone
            self.buttons = buttons
        }
    }

    public static func side(viewerIsCoach: Bool) -> Side { viewerIsCoach ? .coach : .family }

    public static func zone(fallback: TimeZone) -> TimeZone { fallback }

    public static func isChanged(card: JoinCard) -> Bool {
        card.state == "open" && (card.changedNote != nil || !(card.changed ?? []).isEmpty)
    }

    public static func toldName(card: JoinCard, otherName: String?) -> String? {
        guard let otherName, !otherName.isEmpty else { return nil }
        let other = JoinCardFormat.first(otherName)
        let player = JoinCardFormat.first(card.player.name)
        return other == player ? nil : other
    }

    public static func childName(card: JoinCard, viewerPlayerId: String?) -> String? {
        guard let viewerPlayerId, !viewerPlayerId.isEmpty,
              let playerId = card.player.playerId, playerId != viewerPlayerId else { return nil }
        let first = JoinCardFormat.first(card.player.name)
        return first.isEmpty ? nil : first
    }

    public static func shown(card: JoinCard, viewerIsCoach: Bool, fallbackZone: TimeZone, otherName: String? = nil, viewerPlayerId: String? = nil) -> Shown {
        let view = side(viewerIsCoach: viewerIsCoach)
        let zone = zone(fallback: fallbackZone)
        let first = JoinCardFormat.first(card.player.name)
        let who = first.isEmpty ? "Someone" : first
        let coachFirst = JoinCardFormat.first(card.coachName)
        let coach = coachFirst.isEmpty ? "your coach" : coachFirst
        let band = view == .coach ? "\(who) asks to join" : "You asked to join"
        let dayTime = JoinCardFormat.dayTime(startsAt: card.klass.startsAt, endsAt: card.klass.endsAt, timeZone: zone)
        let level = JoinCardFormat.levelLine(level: card.player.level, note: card.player.levelNote)
        let price = JoinCardFormat.money(cents: card.klass.priceCents)
        let waiting: String = {
            guard let count = card.waitingCount, count > 0 else { return "" }
            return " \(count) waiting."
        }()
        let spots: String? = {
            let left = card.klass.spotsLeft ?? 0
            if left > 0 { return "\(left) of \(card.klass.capacity) spots left.\(waiting)" }
            return "Full · \(card.klass.booked) of \(card.klass.capacity) booked.\(waiting)"
        }()
        let changedRows = JoinCardFormat.changedRows(card: card, timeZone: zone)
        let changed = isChanged(card: card)

        if view == .coach {
            return coachShown(card: card, band: band, dayTime: dayTime, level: level, price: price, spots: spots, changedRows: changedRows, changed: changed, who: who, first: first, told: toldName(card: card, otherName: otherName), zone: zone)
        }
        let kid = childName(card: card, viewerPlayerId: viewerPlayerId)
        let familyLevel = kid != nil ? (level != nil ? "\(kid!) · \(level!)" : kid) : level
        return familyShown(card: card, band: band, dayTime: dayTime, level: familyLevel, price: price, changedRows: changedRows, changed: changed, coach: coach, kid: kid, zone: zone)
    }

    private static func coachShown(card: JoinCard, band: String, dayTime: String?, level: String?, price: String, spots: String?, changedRows: [JoinChangedRow], changed: Bool, who: String, first: String, told: String?, zone: TimeZone) -> Shown {
        let title = card.klass.title
        let place = card.klass.place
        let asker = told ?? who
        switch card.state {
        case "open" where changed:
            let note: String? = {
                guard let change = card.changedNote, !change.isEmpty else { return nil }
                return "Changed after \(first.isEmpty ? "they" : first) asked. \(change) You can accept once \(first.isEmpty ? "they ask" : "\(first) asks") again."
            }()
            var buttons: [Button] = []
            if card.allowed.contains("add_to_waitlist") { buttons.append(Button(id: "waitlist", label: "Add to waitlist", style: "primary")) }
            if card.allowed.contains("decline") { buttons.append(Button(id: "decline", label: "Decline", style: "outline")) }
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: changedRows, note: note, answer: nil, answerSecond: nil, answerTone: nil, buttons: buttons)
        case "open":
            var buttons: [Button] = []
            let accept = Button(id: "accept", label: "Accept", style: "primary")
            let waitlist = Button(id: "waitlist", label: "Add to waitlist", style: "outline")
            if (card.klass.spotsLeft ?? 0) > 0 {
                if card.allowed.contains("accept") { buttons.append(accept) }
                if card.allowed.contains("add_to_waitlist") { buttons.append(waitlist) }
            } else {
                if card.allowed.contains("add_to_waitlist") { buttons.append(Button(id: "waitlist", label: "Add to waitlist", style: "primary")) }
                if card.allowed.contains("accept") { buttons.append(Button(id: "accept", label: "Accept", style: "outline")) }
            }
            if card.allowed.contains("decline") { buttons.append(Button(id: "decline", label: "Decline", style: "outline")) }
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: spots, changedRows: [], note: nil, answer: nil, answerSecond: nil, answerTone: nil, buttons: buttons)
        case "accepted":
            let second = told != nil ? "\(who) is in. \(asker) was told." : "\(who) is in and was told."
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "You accepted.", answerSecond: second, answerTone: "yes", buttons: [])
        case "waitlisted":
            let line: String = {
                if let position = card.position {
                    if told != nil { return "\(who) is #\(position) on the waitlist. \(asker) was told." }
                    return "\(who) is #\(position) on the waitlist and was told."
                }
                return "\(who) was on the waitlist."
            }()
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: line, answerSecond: nil, answerTone: "wait", buttons: [])
        case "declined":
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "You declined. \(asker) was told.", answerSecond: nil, answerTone: "no", buttons: [])
        case "withdrawn":
            if card.endReason == "removed" {
                return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: "You took \(who) off the waitlist. \(asker) was told.", answerSecond: nil, answerTone: "off", buttons: [])
            }
            if card.position != nil {
                return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: "\(who) is off the waitlist.", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "\(asker) took the request back.", answerSecond: nil, answerTone: "off", buttons: [])
        case "superseded":
            if card.endReason == "invite_sent" {
                let line = told != nil ? "You sent \(asker) an invite for \(who) for this class." : "You sent \(who) an invite for this class."
                return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: line, answerSecond: nil, answerTone: "yes", buttons: [])
            }
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "\(asker) looked at the change and asked again.", answerSecond: nil, answerTone: "off", buttons: [])
        case "ended":
            if card.position != nil, card.endReason != "cancelled", card.endReason != "started", card.endReason != "blocked" {
                return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: "\(who) was on the waitlist.", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: coachEndedFirst(endReason: card.endReason), answerSecond: coachEndedSecond(endReason: card.endReason), answerTone: "off", buttons: [])
        default:
            return Shown(side: .coach, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "This request ended.", answerSecond: "Nothing was booked or charged.", answerTone: "off", buttons: [])
        }
    }

    private static func familyShown(card: JoinCard, band: String, dayTime: String?, level: String?, price: String, changedRows: [JoinChangedRow], changed: Bool, coach: String, kid: String?, zone: TimeZone) -> Shown {
        let title = card.klass.title
        let place = card.klass.place
        switch card.state {
        case "open" where changed:
            var buttons: [Button] = []
            if card.allowed.contains("review") { buttons.append(Button(id: "review", label: "Review", style: "primary")) }
            if card.allowed.contains("take_back") { buttons.append(Button(id: "take_back", label: "Take it back", style: "danger")) }
            if card.allowed.contains("ask_again") { buttons.append(Button(id: "ask_again", label: "Ask again", style: "primary")) }
            let second: String? = {
                guard let change = card.changedNote, !change.isEmpty else { return "Nothing is booked. Look at it and ask again." }
                return "\(change) Nothing is booked. Look at it and ask again."
            }()
            let coachName = coach == "your coach" ? "Your coach" : coach
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: changedRows, note: nil,
                         answer: "\(coachName) changed this after you asked", answerSecond: second, answerTone: "off", buttons: buttons)
        case "open":
            var buttons: [Button] = []
            if card.allowed.contains("take_back") { buttons.append(Button(id: "take_back", label: "Take it back", style: "danger")) }
            if card.allowed.contains("review") { buttons.append(Button(id: "review", label: "Review", style: "primary")) }
            if card.allowed.contains("ask_again") { buttons.append(Button(id: "ask_again", label: "Ask again", style: "primary")) }
            let coachName = coach == "your coach" ? "Your coach" : coach
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "Waiting for \(coach == "your coach" ? "your coach" : coach)", answerSecond: "Nothing is charged. If \(coachName) accepts, you owe \(price).", answerTone: "wait", buttons: buttons)
        case "accepted":
            if let kid {
                return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: "\(kid) is in this class.", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "\(coach == "your coach" ? "Your coach" : coach) accepted", answerSecond: "You’re in this class.", answerTone: "yes", buttons: [])
        case "waitlisted":
            let line: String = {
                if let kid {
                    if let position = card.position { return "\(kid) is #\(position) on the waitlist, at no charge." }
                    return "\(kid) is on the waitlist, at no charge."
                }
                if let position = card.position { return "You’re #\(position) on the waitlist, at no charge." }
                return "You’re on the waitlist, at no charge."
            }()
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: line, answerSecond: nil, answerTone: "wait", buttons: [])
        case "declined":
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "\(coach == "your coach" ? "Your coach" : coach) declined", answerSecond: "Nothing was charged.", answerTone: "no", buttons: [])
        case "withdrawn":
            if card.endReason == "removed" {
                if let kid {
                    return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                                 answer: "\(coach == "your coach" ? "Your coach" : coach) took \(kid) off the waitlist.", answerSecond: nil, answerTone: "off", buttons: [])
                }
                return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: "You’re not on the waitlist any more.", answerSecond: nil, answerTone: "off", buttons: [])
            }
            if card.position != nil {
                return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: "You’re off the waitlist.", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "You took the request back.", answerSecond: nil, answerTone: "off", buttons: [])
        case "superseded":
            if card.endReason == "invite_sent" {
                return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                             answer: "\(coach == "your coach" ? "Your coach" : coach) sent you an invite for this class", answerSecond: nil, answerTone: "yes", buttons: [])
            }
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "You asked again after it changed", answerSecond: nil, answerTone: "off", buttons: [])
        case "ended":
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: familyEndedFirst(endReason: card.endReason), answerSecond: familyEndedSecond(endReason: card.endReason), answerTone: "off", buttons: [])
        default:
            return Shown(side: .family, band: band, title: title, dayTime: dayTime, level: level, place: place, price: price, spots: nil, changedRows: [], note: nil,
                         answer: "This request is closed", answerSecond: "Nothing was charged.", answerTone: "off", buttons: [])
        }
    }

    private static func coachEndedFirst(endReason: String?) -> String {
        switch endReason {
        case "cancelled": return "This class was cancelled."
        case "started": return "This class has started."
        case "blocked": return "This request is closed."
        default: return "This request ended."
        }
    }

    private static func coachEndedSecond(endReason: String?) -> String {
        switch endReason {
        case "blocked": return "Nothing was booked."
        default: return "Nothing was booked or charged."
        }
    }

    private static func familyEndedFirst(endReason: String?) -> String {
        switch endReason {
        case "cancelled": return "This class was cancelled"
        case "started": return "This class has started"
        case "blocked": return "This request is closed"
        default: return "This request is closed"
        }
    }

    private static func familyEndedSecond(endReason: String?) -> String {
        switch endReason {
        case "blocked": return "Nothing was charged."
        case "cancelled", "started": return "Nothing was booked or charged."
        default: return "Nothing was charged."
        }
    }

    public struct AcceptQuestion: Sendable, Equatable {
        public let title: String
        public let detail: String
        public let confirm: String
    }

    public static func acceptQuestion(card: JoinCard, fallbackZone: TimeZone) -> AcceptQuestion {
        let zone = zone(fallback: fallbackZone)
        let first = JoinCardFormat.first(card.player.name)
        let who = first.isEmpty ? "them" : first
        let day = JoinCardFormat.dayTime(startsAt: card.klass.startsAt, endsAt: card.klass.endsAt, timeZone: zone) ?? ""
        let makes = card.overLimitWouldMake ?? (card.klass.booked + 1)
        var detail = "\(card.klass.title) on \(day) is full (\(card.klass.booked) of \(card.klass.capacity)). That makes \(makes) players, and \(who) will be asked to pay \(JoinCardFormat.money(cents: card.klass.priceCents))."
        let held = card.klass.offeredHeld ?? 0
        if held > 0 {
            detail += " \(held) spots are offered to the waitlist."
        }
        return AcceptQuestion(title: "Let \(who) in anyway?", detail: detail, confirm: "Let \(who) in")
    }

    public struct DeclineQuestion: Sendable, Equatable {
        public let title: String
        public let detail: String
    }

    public static func declineQuestion(card: JoinCard, toldName: String? = nil) -> DeclineQuestion {
        let first = JoinCardFormat.first(card.player.name)
        let who = toldName ?? (first.isEmpty ? "them" : first)
        let told = "\(who) is told. Nothing is booked or charged."
        return DeclineQuestion(title: "Decline \(who)’s request?", detail: told)
    }

    public static func acceptToast(card: JoinCard, toldName: String? = nil) -> String {
        let first = JoinCardFormat.first(card.player.name)
        let who = first.isEmpty ? "They" : first
        if let told = toldName {
            return "\(who) is in and \(told) will be asked to pay \(JoinCardFormat.money(cents: card.klass.priceCents))."
        }
        return "\(who) is in and will be asked to pay \(JoinCardFormat.money(cents: card.klass.priceCents))."
    }

    public static func waitlistToast(card: JoinCard, toldName: String? = nil) -> String {
        let first = JoinCardFormat.first(card.player.name)
        let who = first.isEmpty ? "They" : first
        let place: String = {
            if let told = toldName {
                if let position = card.position { return "\(who) is #\(position) on the waitlist. \(told) was told." }
                return "\(who) was on the waitlist."
            }
            if let position = card.position { return "\(who) is #\(position) on the waitlist and was told." }
            return "\(who) is on the waitlist and was told."
        }()
        return "\(place) \(who) gets the next spot that opens."
    }

    public static let takeBackToast = "You took the request back. Nothing was charged."
}

public struct JoinChangedRow: Sendable, Equatable {
    public let field: String
    public let old: String
    public let new: String
    public init(field: String, old: String, new: String) {
        self.field = field
        self.old = old
        self.new = new
    }
}

public enum JoinCardFormat {
    public static func first(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    public static func money(cents: Int) -> String {
        if cents % 100 == 0 { return "$\(cents / 100)" }
        return String(format: "$%d.%02d", cents / 100, abs(cents % 100))
    }

    public static func dayTime(startsAt: Date?, endsAt: Date?, timeZone: TimeZone) -> String? {
        guard let startsAt else { return nil }
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US")
        day.timeZone = timeZone
        day.dateFormat = "EEE, MMM d"
        let range = timeRange(startsAt: startsAt, endsAt: endsAt, timeZone: timeZone)
        return "\(day.string(from: startsAt)) · \(range)"
    }

    public static func timeRange(startsAt: Date?, endsAt: Date?, timeZone: TimeZone) -> String {
        guard let startsAt else { return "" }
        let hour = DateFormatter()
        hour.locale = Locale(identifier: "en_US")
        hour.timeZone = timeZone
        hour.dateFormat = "h"
        let full = DateFormatter()
        full.locale = Locale(identifier: "en_US")
        full.timeZone = timeZone
        full.dateFormat = "h:mm"
        let mark = DateFormatter()
        mark.locale = Locale(identifier: "en_US")
        mark.timeZone = timeZone
        mark.dateFormat = "a"
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        func part(_ date: Date) -> String {
            calendar.component(.minute, from: date) == 0 ? hour.string(from: date) : full.string(from: date)
        }
        guard let endsAt else { return "\(part(startsAt)) \(mark.string(from: startsAt))" }
        let startPart = part(startsAt)
        let endPart = part(endsAt)
        let endMark = mark.string(from: endsAt)
        if mark.string(from: startsAt) == endMark {
            return "\(startPart)–\(endPart) \(endMark)"
        }
        return "\(startPart) \(mark.string(from: startsAt))–\(endPart) \(endMark)"
    }

    public static func needsNote(_ note: String?) -> String? {
        guard let text = note, !text.isEmpty else { return nil }
        if text.first?.isNumber == true { return "needs \(text)" }
        return text
    }

    public static func levelLine(level: String?, note: String?) -> String? {
        let parts = [level, needsNote(note)].compactMap { $0 }.filter { !$0.isEmpty }
        if parts.isEmpty { return nil }
        return parts.joined(separator: " · ")
    }

    public static func changedRows(card: JoinCard, timeZone: TimeZone) -> [JoinChangedRow] {
        (card.changed ?? []).compactMap { change -> JoinChangedRow? in
            switch change.field {
            case "price":
                guard let old = cents(change.old), let new = cents(change.new) else { return nil }
                return JoinChangedRow(field: "price", old: money(cents: old), new: money(cents: new))
            case "time":
                guard let old = isoDate(change.old), let new = isoDate(change.new) else { return nil }
                guard let oldLine = dayTime(startsAt: old, endsAt: nil, timeZone: timeZone),
                      let newLine = dayTime(startsAt: new, endsAt: nil, timeZone: timeZone) else { return nil }
                return JoinChangedRow(field: "time", old: oldLine, new: newLine)
            case "place":
                guard let old = text(change.old), let new = text(change.new) else { return nil }
                return JoinChangedRow(field: "place", old: old, new: new)
            default:
                return nil
            }
        }
    }

    public static func cents(_ value: JSONValue?) -> Int? {
        guard let value else { return nil }
        if case .number(let double) = value { return Int(double) }
        return nil
    }

    public static func text(_ value: JSONValue?) -> String? {
        guard let value, case .string(let string) = value, !string.isEmpty else { return nil }
        return string
    }

    public static func isoDate(_ value: JSONValue?) -> Date? {
        guard let raw = text(value) else { return nil }
        return VamoJSON.parseDate(raw)
    }
}

public enum JoinTransport {
    public static func accept(api: APIClient, card: JoinCard, allowOverLimit: Bool) async throws(APIError) -> JoinCard {
        try await api.run(.acceptJoinRequest, AcceptJoinInput(requestId: card.requestId, version: card.version, allowOverLimit: allowOverLimit ? true : nil), idempotencyKey: UUID().uuidString.lowercased())
    }

    public static func waitlist(api: APIClient, card: JoinCard) async throws(APIError) -> JoinCard {
        try await api.run(.waitlistJoinRequest, WaitlistJoinInput(requestId: card.requestId, version: card.version), idempotencyKey: UUID().uuidString.lowercased())
    }

    public static func decline(api: APIClient, card: JoinCard) async throws(APIError) -> JoinCard {
        try await api.run(.declineJoinRequest, DeclineJoinInput(requestId: card.requestId, version: card.version), idempotencyKey: UUID().uuidString.lowercased())
    }

    public static func takeBack(api: APIClient, card: JoinCard, token: String?) async throws(APIError) -> JoinCard {
        try await api.run(.takeBackRequest, TakeBackRequestInput(bookingId: card.requestId, version: card.version, token: token, requestId: UUID().uuidString.lowercased()))
    }
}
