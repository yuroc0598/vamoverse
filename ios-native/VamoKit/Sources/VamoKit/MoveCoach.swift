import Foundation

public struct MoveWishPlace: Encodable, Sendable, Equatable {
    public let courtId: String?
    public let text: String?

    private enum Keys: String, CodingKey { case courtId, text }

    public init(courtId: String) { self.courtId = courtId; self.text = nil }
    public init(text: String) { self.courtId = nil; self.text = text }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(courtId, forKey: .courtId)
        try c.encodeIfPresent(text, forKey: .text)
    }
}

public struct MoveWish: Encodable, Sendable, Equatable {
    public let sessionId: String?
    public let dayId: String?
    public let scope: String
    public let date: String?
    public let startTime: String?
    public let durationMinutes: Int?
    public let place: MoveWishPlace?

    private enum Keys: String, CodingKey { case sessionId, dayId, scope, date, startTime, durationMinutes, place }

    public init(sessionId: String? = nil, dayId: String? = nil, scope: String, date: String? = nil, startTime: String? = nil, durationMinutes: Int? = nil, place: MoveWishPlace? = nil) {
        self.sessionId = sessionId; self.dayId = dayId; self.scope = scope
        self.date = date; self.startTime = startTime; self.durationMinutes = durationMinutes; self.place = place
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(sessionId, forKey: .sessionId)
        try c.encodeIfPresent(dayId, forKey: .dayId)
        try c.encode(scope, forKey: .scope)
        try c.encodeIfPresent(date, forKey: .date)
        try c.encodeIfPresent(startTime, forKey: .startTime)
        try c.encodeIfPresent(durationMinutes, forKey: .durationMinutes)
        try c.encodeIfPresent(place, forKey: .place)
    }
}

public struct CoachMovePreviewBooked: Decodable, Sendable, Equatable {
    public let families: Int
    public let players: Int
    public let countAs: String?
    public let names: [String]
}

public struct CoachMovePreviewInvited: Decodable, Sendable, Equatable {
    public let names: [String]
}

public struct CoachMovePreviewDate: Decodable, Sendable, Equatable, Identifiable {
    public let sessionId: String?
    public let dayId: String?
    public let title: String
    public let kind: String
    public let old: MoveEndpoint
    public let new: MoveEndpoint
    public let booked: Bool

    public var id: String { sessionId ?? dayId ?? title }

    private enum Keys: String, CodingKey { case sessionId, dayId, title, kind, old, new, booked }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        sessionId = try? c.decodeIfPresent(String.self, forKey: .sessionId)
        dayId = try? c.decodeIfPresent(String.self, forKey: .dayId)
        title = try c.decode(String.self, forKey: .title)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? "group"
        old = try c.decode(MoveEndpoint.self, forKey: .old)
        new = try c.decode(MoveEndpoint.self, forKey: .new)
        if let flag = try? c.decode(Bool.self, forKey: .booked) {
            self.booked = flag
        } else if let num = try? c.decode(Int.self, forKey: .booked) {
            self.booked = num > 0
        } else {
            self.booked = false
        }
    }
}

public struct CoachMovePreviewClash: Decodable, Sendable, Equatable {
    public let date: String?
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
}

public struct CoachMovePreviewRefusal: Decodable, Sendable, Equatable {
    public let reason: String
    public let sessionId: String?
    public let dayId: String?
    public let title: String?
    public let startsAt: Date?
    public let endsAt: Date?
}

public struct CoachMovePreview: Decodable, Sendable, Equatable {
    public let version: String
    public let kind: String
    public let onlyInvited: Bool
    public let reasonNeeded: Bool
    public let booked: CoachMovePreviewBooked
    public let invited: CoachMovePreviewInvited
    public let dates: [CoachMovePreviewDate]
    public let clashes: [CoachMovePreviewClash]
    public let refusal: CoachMovePreviewRefusal?
    public let message: String?

    public var isClass: Bool { kind == "class" }
    public var hasBooked: Bool { booked.players > 0 }

    private enum Keys: String, CodingKey { case version, kind, onlyInvited, reasonNeeded, booked, invited, dates, clashes, refusal, message }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        version = try c.decode(String.self, forKey: .version)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? "class"
        onlyInvited = (try? c.decodeIfPresent(Bool.self, forKey: .onlyInvited)) ?? false
        reasonNeeded = (try? c.decodeIfPresent(Bool.self, forKey: .reasonNeeded)) ?? true
        booked = try c.decode(CoachMovePreviewBooked.self, forKey: .booked)
        invited = (try? c.decodeIfPresent(CoachMovePreviewInvited.self, forKey: .invited)) ?? CoachMovePreviewInvited(names: [])
        dates = (try? c.decodeIfPresent([CoachMovePreviewDate].self, forKey: .dates)) ?? []
        clashes = (try? c.decodeIfPresent([CoachMovePreviewClash].self, forKey: .clashes)) ?? []
        refusal = try? c.decodeIfPresent(CoachMovePreviewRefusal.self, forKey: .refusal)
        message = try? c.decodeIfPresent(String.self, forKey: .message)
    }
}

public struct CoachMovePreviewInput: Encodable, Sendable, Equatable {
    public let wish: MoveWish
    public init(wish: MoveWish) { self.wish = wish }
}

public struct DayMoveWish: Encodable, Sendable, Equatable {
    public let date: String?
    public let startTime: String?
    public let endTime: String?
    public let place: MoveWishPlace?

    private enum Keys: String, CodingKey { case date, startTime, endTime, place }

    public init(date: String? = nil, startTime: String? = nil, endTime: String? = nil, place: MoveWishPlace? = nil) {
        self.date = date; self.startTime = startTime; self.endTime = endTime; self.place = place
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(date, forKey: .date)
        try c.encodeIfPresent(startTime, forKey: .startTime)
        try c.encodeIfPresent(endTime, forKey: .endTime)
        try c.encodeIfPresent(place, forKey: .place)
    }
}

public struct DayMovePreviewInput: Encodable, Sendable, Equatable {
    public let eventId: String
    public let dayId: String
    public let wish: DayMoveWish
    public init(eventId: String, dayId: String, wish: DayMoveWish) {
        self.eventId = eventId; self.dayId = dayId; self.wish = wish
    }
}

public struct DayMoveSendInput: Encodable, Sendable, Equatable {
    public let eventId: String
    public let dayId: String
    public let wish: DayMoveWish
    public let version: String
    public let reasonKey: String?
    public let note: String?
    public let allowOverlap: Bool?
    public let supersedes: String?
    public init(eventId: String, dayId: String, wish: DayMoveWish, version: String, reasonKey: String? = nil, note: String? = nil, allowOverlap: Bool? = nil, supersedes: String? = nil) {
        self.eventId = eventId; self.dayId = dayId; self.wish = wish; self.version = version
        self.reasonKey = reasonKey; self.note = note; self.allowOverlap = allowOverlap; self.supersedes = supersedes
    }
}

public struct CoachMoveSendInput: Encodable, Sendable, Equatable {
    public let wish: MoveWish
    public let version: String
    public let reasonKey: String?
    public let note: String?
    public let ifDeclined: String?
    public let allowOverlap: Bool?
    public let supersedes: String?

    public init(wish: MoveWish, version: String, reasonKey: String? = nil, note: String? = nil, ifDeclined: String? = nil, allowOverlap: Bool? = nil, supersedes: String? = nil) {
        self.wish = wish; self.version = version; self.reasonKey = reasonKey; self.note = note
        self.ifDeclined = ifDeclined; self.allowOverlap = allowOverlap; self.supersedes = supersedes
    }
}

public struct CoachMoveNowOpenInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let version: String
    public let seenAnswered: Int
    public init(changeId: String, version: String, seenAnswered: Int) {
        self.changeId = changeId; self.version = version; self.seenAnswered = seenAnswered
    }
}

public struct CoachMoveRetractInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let version: String
    public init(changeId: String, version: String) { self.changeId = changeId; self.version = version }
}

public struct CoachMoveAnswerInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let version: String
    public let choice: String
    public init(changeId: String, version: String, choice: String) {
        self.changeId = changeId; self.version = version; self.choice = choice
    }
}

public struct CoachMoveIdInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public init(changeId: String) { self.changeId = changeId }
}

public struct CoachMoveResult: Decodable, Sendable, Equatable {
    public let card: MoveCard?
    public let movedDates: [String]?

    private enum Keys: String, CodingKey { case card, movedDates }

    public init(from decoder: Decoder) throws {
        if let card = try? MoveCard(from: decoder) {
            self.card = card
            self.movedDates = nil
            return
        }
        let c = try decoder.container(keyedBy: Keys.self)
        card = try? c.decodeIfPresent(MoveCard.self, forKey: .card)
        movedDates = try? c.decodeIfPresent([String].self, forKey: .movedDates)
    }
}

extension Operation {
    public static let coachMoveNow = Operation(name: "coachMoveNow", method: .post, path: "/v1/coach/move-now", pathFields: [], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let coachMoveNowOpen = Operation(name: "coachMoveNowOpen", method: .post, path: "/v1/coach/move-requests/{changeId}/move-now", pathFields: ["changeId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let dayMovePreview = Operation(name: "dayMovePreview", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/move-preview", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: [], hasBody: true, idempotent: false, paged: false)
    public static let dayMoveAsk = Operation(name: "dayMoveAsk", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/move-requests", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
    public static let dayMoveNow = Operation(name: "dayMoveNow", method: .post, path: "/v1/host/events/{eventId}/days/{dayId}/move-now", pathFields: ["eventId", "dayId"], queryFields: [], headerFields: ["requestId"], hasBody: true, idempotent: true, paged: false)
}

extension Call where Input == CoachMovePreviewInput, Output == CoachMovePreview { public static var previewCoachMove: Self { .init(.previewCoachMove) } }
extension Call where Input == DayMovePreviewInput, Output == CoachMovePreview { public static var dayMovePreview: Self { .init(.dayMovePreview) } }
extension Call where Input == CoachMoveSendInput, Output == CoachMoveResult { public static var createCoachMoveRequest: Self { .init(.createCoachMoveRequest) } }
extension Call where Input == DayMoveSendInput, Output == CoachMoveResult { public static var dayMoveAsk: Self { .init(.dayMoveAsk) } }
extension Call where Input == CoachMoveSendInput, Output == CoachMoveResult { public static var coachMoveNow: Self { .init(.coachMoveNow) } }
extension Call where Input == DayMoveSendInput, Output == CoachMoveResult { public static var dayMoveNow: Self { .init(.dayMoveNow) } }
extension Call where Input == CoachMoveNowOpenInput, Output == CoachMoveResult { public static var coachMoveNowOpen: Self { .init(.coachMoveNowOpen) } }
extension Call where Input == CoachMoveRetractInput, Output == CoachMoveResult { public static var retractCoachMoveRequest: Self { .init(.retractCoachMoveRequest) } }
extension Call where Input == CoachMoveAnswerInput, Output == MoveStatusResult { public static var answerCoachMoveRequest: Self { .init(.answerCoachMoveRequest) } }
extension Call where Input == CoachMoveIdInput, Output == MoveCard { public static var getCoachMoveRequest: Self { .init(.getCoachMoveRequest) } }

public enum MoveCoachCopy {
    public static let title = "Move"
    public static let close = "Close"
    public static let allFromThenOn = "All from then on"
    public static let newDay = "New day"
    public static let newTime = "New time"
    public static let whereLabel = "Where"
    public static let pickNew = "Pick a new day, time or place"
    public static let whosBooked = "Who’s booked"
    public static let notePrompt = "Add a note (optional)"
    public static let moveNow = "Move now"
    public static let moved = "Moved."
    public static let move = "Move"
    public static let moveAnyway = "Move anyway"
    public static let askAnyway = "Ask anyway"
    public static let back = "Back"
    public static let updateInvite = "Update invite"
    public static let changeRequest = "Change request"
    public static let keepTime = "Keep current time"
    public static let keepPlace = "Keep current place"
    public static let whoAnswered = "Who answered"
    public static let acceptChange = "Accept change"
    public static let decline = "Decline"
    public static let goBack = "Go back"
    public static let whatChanged = "What changed"
    public static let chooseReason = "Choose a reason first."
    public static let noAnswerYet = "No answer yet"
    public static let accepted = "Accepted"
    public static let declined = "Declined"

    public static func sameChange(days: [String]) -> String {
        if days.count > 1 {
            let head = days.dropLast().joined(separator: ", ")
            return "Same change for \(days.count) dates: \(head) and \(days.last ?? "")"
        }
        return "Same change for \(days.count) dates: \(days.first ?? "")"
    }

    public static func cardHeading(preview: CoachMovePreview) -> String? {
        if preview.onlyInvited { return "The invite changes at once" }
        if !preview.hasBooked { return nil }
        if !preview.isClass {
            let name = MoveCopy.firstName(preview.booked.names.first ?? "")
            return "\(name) has to accept first"
        }
        if preview.booked.countAs == "families" {
            if preview.booked.families == 1, let full = preview.booked.names.first { return "\(MoveCopy.firstName(full)) is booked" }
            return "\(preview.booked.families) families are booked"
        }
        if preview.booked.players == 1, let full = preview.booked.names.first { return "\(MoveCopy.firstName(full)) is booked" }
        return "\(preview.booked.players) players are booked"
    }

    public static func seesLine(preview: CoachMovePreview, camp: Bool) -> String? {
        if preview.onlyInvited {
            let name = MoveCopy.firstName(preview.invited.names.first ?? preview.booked.names.first ?? "")
            return "\(name) sees this."
        }
        if !preview.hasBooked { return nil }
        if !preview.isClass {
            let name = MoveCopy.firstName(preview.booked.names.first ?? "")
            return "\(name) sees this."
        }
        if preview.booked.countAs == "families" && preview.booked.families == 1, let full = preview.booked.names.first {
            return "\(MoveCopy.firstName(full)) sees this."
        }
        return camp ? "Everyone in the camp sees this." : "Everyone in the class sees this."
    }

    public static func askButton(preview: CoachMovePreview) -> String? {
        if preview.onlyInvited { return nil }
        if !preview.isClass {
            let name = MoveCopy.firstName(preview.booked.names.first ?? "")
            return "Ask \(name)"
        }
        if preview.booked.countAs == "families" {
            if preview.booked.families == 1, let full = preview.booked.names.first { return "Ask \(MoveCopy.firstName(full)) first" }
            return "Ask \(preview.booked.families) families first"
        }
        if preview.booked.players == 1, let full = preview.booked.names.first { return "Ask \(MoveCopy.firstName(full)) first" }
        return "Ask \(preview.booked.players) players first"
    }

    public static func moveNowNote(placeOnly: Bool) -> String {
        let what = placeOnly ? "place" : "time"
        return "Everyone booked keeps the spot and is told. If the new \(what) doesn’t work for someone, cancelling is free until it starts."
    }

    public static func askFirstNote(camp: Bool, several: Bool) -> String {
        let noun = camp ? "The camp day" : (several ? "Each date" : "The class")
        return "\(noun) moves once everyone has answered and at least one player accepts. If everyone declines, it stays. A player who declines comes off, at no charge."
    }

    public static let askFirstNoteOne = "Until then the current time counts. Both times stay on the calendar as waiting."

    public static func ifDeclines(name: String) -> String {
        "If \(name) declines"
    }

    public static func keepAsIs(noun: String) -> String {
        "Keep the \(noun) as it is"
    }

    public static func cancelAtNoCharge(noun: String) -> String {
        "Cancel the \(noun), at no charge"
    }

    public static let replacesWaiting = "This replaces the request that is waiting."
    public static let inviteUpdated = "Invite updated."

    public static func coachNoun(sessionKind: String) -> String {
        switch sessionKind {
        case "hitting": return "session"
        case "camp": return "camp day"
        case "tournament": return "tournament"
        case "class", "group", "semi_private": return "class"
        default: return "lesson"
        }
    }

    public static func answerWord(_ answer: String?) -> String {
        switch answer {
        case "yes": return accepted
        case "no": return declined
        default: return noAnswerYet
        }
    }

    public static func whatText(changesTime: Bool, changesPlace: Bool) -> String {
        if changesTime && changesPlace { return "time or place" }
        if changesPlace { return "place" }
        return "time"
    }

    public static func campPanelTerms() -> String {
        "If the camp day moves, only players who decline come off, at no charge. If it stays, everyone keeps their spot."
    }

    public static func clashLine(title: String, start: Date, end: Date, timeZone: String) -> String {
        "\(title), \(MoveWhen.dayRange(start: start, end: end, timeZone: timeZone)), is at the same time."
    }

    public static func sentWaiting(name: String) -> String {
        "Sent. Waiting for \(name)."
    }

    public static func sentLine(preview: CoachMovePreview, total: Int) -> String {
        if !preview.isClass {
            let name = MoveCopy.firstName(preview.booked.names.first ?? "")
            return "Sent. Waiting for \(name)."
        }
        if preview.booked.countAs == "families" && preview.booked.families == 1 {
            let name = MoveCopy.firstName(preview.booked.names.first ?? "")
            return "Sent to \(name). \(total) \(total == 1 ? "child" : "children") to answer for."
        }
        if preview.booked.families > 1 && preview.booked.countAs == "families" {
            return "Sent to \(preview.booked.families) families. Waiting for answers."
        }
        if preview.booked.players == 1 {
            let name = MoveCopy.firstName(preview.booked.names.first ?? "")
            return "Sent to \(name). 1 player to answer for."
        }
        return "Sent to \(preview.booked.players) players. Waiting for answers."
    }

    public static func movedNowLine(preview: CoachMovePreview) -> String {
        if preview.booked.families == 1, let first = preview.booked.names.first {
            let name = MoveCopy.firstName(first)
            return "Moved. \(name) is told."
        }
        if preview.booked.families > 1 { return "Moved. \(preview.booked.families) families are told." }
        if preview.booked.players > 0 { return "Moved. \(preview.booked.players) players are told." }
        return "Moved."
    }

    public static func pendingHeading(card: MoveCard) -> String {
        if card.kind == "one_on_one" {
            return "Waiting for \(MoveCopy.firstName(card.players.first?.name ?? card.askedByName))"
        }
        var parts: [String] = []
        if card.counts.accepted > 0 { parts.append("\(card.counts.accepted) of \(card.counts.total) accepted") }
        if card.counts.declined > 0 { parts.append("\(card.counts.declined) declined") }
        if card.counts.pending > 0 { parts.append("\(card.counts.pending) to answer") }
        return parts.isEmpty ? "Waiting for answers" : parts.joined(separator: " · ")
    }

    public static func pendingSingleText(askedBy: String?, name: String, noun: String, ifDeclined: String?, old: MoveEndpoint, timeZone: String) -> String {
        let span = MoveWhen.dayRange(start: old.startsAt, end: old.endsAt, timeZone: timeZone)
        let cap = askedBy == "player" ? "If you decline" : "If \(name) declines"
        if ifDeclined == "cancel" {
            return "\(cap), the \(noun) is cancelled. \(name) won’t be charged. Anything already paid is refunded."
        }
        return "\(cap), the \(noun) stays at \(span)."
    }

    public static func deadlineLine(oneOnOne: Bool, hitting: Bool, camp: Bool, answerBy: Date?, timeZone: String) -> String {
        guard let answerBy else { return "" }
        let by = MoveWhen.dayTime(answerBy, timeZone: timeZone)
        if oneOnOne {
            let noun = hitting ? "session" : "lesson"
            return "No answer by \(by)? The \(noun) stays at its current time."
        }
        if camp { return "If any reply is missing by \(by), the camp day stays at its current time." }
        return "If any reply is missing by \(by), the class stays at its current time."
    }

    public static let classPanelTerms = "If the class moves, only players who decline come off, at no charge. If it stays, everyone keeps their spot."

    public static func declineCancelTitle(name: String, noun: String) -> String {
        "Cancel \(name)’s \(noun)?"
    }

    public static func declineCancelBody(name: String, noun: String, what: String, old: MoveEndpoint, timeZone: String) -> String {
        let span = MoveWhen.dayRange(start: old.startsAt, end: old.endsAt, timeZone: timeZone)
        return "\(name) chose to cancel if the new \(what) doesn’t work. If you decline, the \(noun) on \(span) is cancelled."
    }

    public static func declineCancelMoney(name: String) -> String {
        "\(name) isn’t charged. Anything already paid is refunded."
    }

    public static func refusalLine(reason: String?, title: String?, start: Date?, end: Date?, timeZone: String, message: String?) -> String {
        switch reason {
        case "same_class_overlap", "same_camp_overlap":
            if let title, let start, let end {
                return sameClass(title: title, start: start, end: end, timeZone: timeZone)
            }
            return message ?? "Pick another day or time."
        case "time_passed":
            return "That time has passed. Pick another day or time."
        case "ends_after_midnight":
            return "It would end after midnight. Pick another day or time."
        case "day_ask_open":
            if let start, let end {
                return "You already asked to move another camp day to \(MoveWhen.dayRange(start: start, end: end, timeZone: timeZone)). Pick another day or time."
            }
            return message ?? "Pick another day or time."
        case "camp_days_not_yet":
            return message ?? "Pick another day or time."
        case "session_started", "session_gap_required", "version_changed", "nothing_changed":
            return message ?? "Pick another day or time."
        default:
            return message ?? "Pick another day or time."
        }
    }

    public static func moveNowQuestion(count: Int, camp: Bool) -> String {
        if count > 1 { return "Move all \(count) dates now?" }
        return camp ? "Move the camp day now?" : "Move the class now?"
    }

    public static func keepLabel(count: Int, changesTime: Bool, changesPlace: Bool) -> String {
        if count > 1 { return "Keep all \(count) dates" }
        if changesPlace && !changesTime { return keepPlace }
        return keepTime
    }

    public static func moveNowPlayerLines(players: [MovePlayer]) -> [String] {
        players.compactMap { player in
            let name = MoveCopy.firstName(player.name)
            if player.answer == "no" { return "\(name) declined and comes off, at no charge." }
            if player.answer != "yes" { return "\(name) hasn’t answered. \(name) keeps the spot, and cancelling is free until it starts." }
            return nil
        }
    }

    public static func moveNowChangedLine(before: MoveCard, fresh: MoveCard) -> String {
        let newly = fresh.players.filter { player in
            (player.answer == "yes" || player.answer == "no") && before.players.first(where: { $0.playerId == player.playerId })?.answer != player.answer
        }
        let declined = newly.filter { $0.answer == "no" }.map { MoveCopy.firstName($0.name) }
        var out = ""
        if !declined.isEmpty {
            out += declined.joined(separator: " and ") + " declined and will come off at no charge. "
        }
        if fresh.counts.accepted > 0 {
            out += "\(fresh.counts.accepted) keep their spots. "
        }
        return out + "Nothing moved yet."
    }

    public static func outcomeLines(card: MoveCard) -> [String] {
        guard let first = card.dates.first else { return ["The request ended."] }
        let oldSpan = MoveWhen.headline(time: MoveWhen.dayRange(start: first.old.startsAt, end: first.old.endsAt, timeZone: first.timezone), place: first.oldPlace ?? first.old.place, changes: first.changes)
        let to = first.new
        let newSpan = MoveWhen.headline(time: MoveWhen.dayRange(start: to.startsAt, end: to.endsAt, timeZone: first.timezone), place: first.newPlace ?? to.place, changes: first.changes)
        let off = card.players.filter { $0.answer == "no" }.map { MoveCopy.firstName($0.name) }
        let offList = off.joined(separator: " and ")
        if card.state == "applied", card.appliedBy == "move_now" {
            var lines = ["Moved from \(oldSpan). Everyone was told."]
            if !off.isEmpty { lines.append("\(offList) came off.") }
            return lines
        }
        if card.state == "applied" {
            var lines = ["Now \(newSpan)."]
            if !off.isEmpty { lines.append("\(offList) came off.") }
            return lines
        }
        if card.endReason == "kept" { return ["You kept \(oldSpan)."] }
        if card.endReason == "expired" { return ["No answer in time. It stays at \(oldSpan)."] }
        return ["The request ended."]
    }

    public static func movedLine(card: MoveCard) -> String {
        let asker = MoveCopy.firstName(card.askedByName)
        let moved = card.dates.filter { $0.state != "cancelled" }
        if moved.count > 1 { return "Moved \(moved.count) dates. \(asker) is told." }
        guard let first = moved.first else { return "Moved. \(asker) is told." }
        let to = first.new
        let span = MoveWhen.headline(time: MoveWhen.dayRange(start: to.startsAt, end: to.endsAt, timeZone: first.timezone), place: first.newPlace ?? to.place, changes: first.changes)
        return "Moved to \(span). \(asker) is told."
    }

    public static func stayedLine(card: MoveCard) -> String {
        let asker = MoveCopy.firstName(card.askedByName)
        guard let first = card.dates.first else { return "It stays as it is. \(asker) is told." }
        let from = first.old
        let span = MoveWhen.headline(time: MoveWhen.dayRange(start: from.startsAt, end: from.endsAt, timeZone: first.timezone), place: first.oldPlace ?? from.place, changes: first.changes)
        if card.kind == "one_on_one" { return "Declined. It stays at \(span). \(asker) is told." }
        return "The class stays at \(span). \(asker) is told."
    }

    public static func keptLine(card: MoveCard) -> String {
        guard let first = card.dates.first else { return "You kept the current time." }
        let from = first.old
        return "You kept \(MoveWhen.headline(time: MoveWhen.dayRange(start: from.startsAt, end: from.endsAt, timeZone: first.timezone), place: first.oldPlace ?? from.place, changes: first.changes))."
    }

    public static let playersChanged = "The players or booking details changed. Check the request before sending."

    public static func clashNote(asking: Bool) -> String {
        asking ? "If the answer is yes, both bookings stay and Calendar marks the clash." : "If you move it, both bookings stay and Calendar marks the clash."
    }

    public static func busyOn(dates: Int) -> String {
        "You’re busy on \(dates) of these dates"
    }

    public static func sameClass(title: String, start: Date, end: Date, timeZone: String) -> String {
        "\(title) already has a session on \(MoveWhen.dayRange(start: start, end: end, timeZone: timeZone)). Pick another day or time."
    }

    public static func wantsToMove(name: String, noun: String) -> String {
        "\(name) wants to move this \(noun)"
    }
}
