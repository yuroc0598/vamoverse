import Foundation

public struct CohostDay: Decodable, Sendable, Equatable {
    public let startsAt: Date
    public let endsAt: Date
}

public struct CohostPerson: Decodable, Sendable, Equatable {
    public let userId: String
    public let name: String
    public let photoUrl: String?
}

public struct CohostCard: Decodable, Sendable, Equatable {
    public let hostId: String
    public let eventId: String
    public let title: String
    public let kind: String
    public let days: [CohostDay]
    public let timezone: String
    public let place: String?
    public let inviter: CohostPerson
    public let invitee: CohostPerson
    public let powersText: String?
    public let powersShort: String?
    public let state: String
    public let canAnswer: Bool
    public let path: String?
    public let side: String?

    private enum Keys: String, CodingKey {
        case hostId, eventId, title, kind, days, timezone, place, inviter, invitee, powersText, powersShort, state, canAnswer, path, side
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        hostId = (try? c.decodeIfPresent(String.self, forKey: .hostId)) ?? ""
        eventId = (try? c.decodeIfPresent(String.self, forKey: .eventId)) ?? ""
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? ""
        days = (try? c.decodeIfPresent([CohostDay].self, forKey: .days)) ?? []
        timezone = (try? c.decodeIfPresent(String.self, forKey: .timezone)) ?? ""
        place = (try? c.decodeIfPresent(String.self, forKey: .place)) ?? nil
        inviter = (try? c.decodeIfPresent(CohostPerson.self, forKey: .inviter)) ?? CohostPerson(userId: "", name: "", photoUrl: nil)
        invitee = (try? c.decodeIfPresent(CohostPerson.self, forKey: .invitee)) ?? CohostPerson(userId: "", name: "", photoUrl: nil)
        powersText = (try? c.decodeIfPresent(String.self, forKey: .powersText)) ?? nil
        powersShort = (try? c.decodeIfPresent(String.self, forKey: .powersShort)) ?? nil
        state = (try? c.decodeIfPresent(String.self, forKey: .state)) ?? ""
        canAnswer = (try? c.decodeIfPresent(Bool.self, forKey: .canAnswer)) ?? false
        path = (try? c.decodeIfPresent(String.self, forKey: .path)) ?? nil
        side = (try? c.decodeIfPresent(String.self, forKey: .side)) ?? nil
    }
}

extension EventDetail {
    public var isInvitation: Bool { myRole == "invited" || myRole == "pending_host_approval" }
}

public enum CohostCardFormat {
    public static let pageTitle = "Event invitation"
    public static let closed = "This invitation isn’t open any more."

    public static func kindLabel(kind: String) -> String {
        switch kind {
        case "camp": return "Camp"
        case "tournament", "match": return "Tournament"
        case "clinic": return "Clinic"
        default: return kind.isEmpty ? "" : kind.prefix(1).uppercased() + kind.dropFirst()
        }
    }

    public static func dateLine(days: [CohostDay], timeZone: TimeZone) -> String {
        guard let first = days.first else { return "" }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        if days.count == 1 {
            if calendar.isDate(first.startsAt, inSameDayAs: first.endsAt) {
                return "\(InviteCardFormat.day(first.startsAt, timeZone: timeZone)) · \(InviteCardFormat.range(start: first.startsAt, end: first.endsAt, timeZone: timeZone))"
            }
            return "\(InviteCardFormat.daySpan(start: first.startsAt, end: first.endsAt, timeZone: timeZone)) · \(InviteCardFormat.range(start: first.startsAt, end: first.endsAt, timeZone: timeZone))"
        }
        guard let last = days.last else { return "" }
        return "\(InviteCardFormat.daySpan(start: first.startsAt, end: last.endsAt, timeZone: timeZone)) · \(InviteCardFormat.range(start: first.startsAt, end: first.endsAt, timeZone: timeZone))"
    }
}

public enum CohostCardShown {
    public enum Side: Sendable, Equatable {
        case inviter
        case invited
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
        public let cohost: String?
        public let answer: String?
        public let answerSecond: String?
        public let answerTone: String?
        public let buttons: [Button]
    }

    public static func side(card: CohostCard, readerUserId: String?) -> Side {
        if card.side == "sent" { return .inviter }
        if card.side == "received" { return .invited }
        if let reader = readerUserId, !reader.isEmpty {
            if !card.inviter.userId.isEmpty, reader == card.inviter.userId { return .inviter }
            if !card.invitee.userId.isEmpty, reader == card.invitee.userId { return .invited }
        }
        return card.canAnswer ? .invited : .inviter
    }

    public static func zone(card: CohostCard, fallback: TimeZone) -> TimeZone {
        if !card.timezone.isEmpty, let zone = TimeZone(identifier: card.timezone) { return zone }
        return fallback
    }

    public static func shown(card: CohostCard, readerUserId: String?, fallbackZone: TimeZone) -> Shown {
        let view = side(card: card, readerUserId: readerUserId)
        let zone = zone(card: card, fallback: fallbackZone)
        let host = InviteCardFormat.first(card.inviter.name)
        let guest = InviteCardFormat.first(card.invitee.name)
        let band = view == .inviter ? "You sent an invitation" : "\(host.isEmpty ? "Your coach" : host) invites you"
        let title = "Co-host \(card.title)"
        let kindLabel = CohostCardFormat.kindLabel(kind: card.kind)
        let dateLine = CohostCardFormat.dateLine(days: card.days, timeZone: zone)
        let cohost = card.powersShort
        let viewButton = Button(id: "view", label: "View invite", style: "primary")

        switch card.state {
        case "open":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: guest.isEmpty ? "Waiting for an answer" : "Waiting for \(guest)", answerSecond: nil, answerTone: "wait", buttons: [viewButton])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "Your answer is needed", answerSecond: nil, answerTone: nil, buttons: [viewButton])
        case "waiting":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: "\(guest.isEmpty ? "They" : guest) accepted", answerSecond: "Tap Allow to give access.", answerTone: nil,
                             buttons: [Button(id: "viewRequest", label: "View request", style: "primary")])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "You accepted", answerSecond: "\(host.isEmpty ? "The organizer" : host) has to approve before you can help run it.", answerTone: nil, buttons: [])
        case "accepted":
            if view == .inviter {
                let name = guest.isEmpty ? "They" : guest
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: "\(name) accepted", answerSecond: "\(name) is a co-host.", answerTone: "yes",
                             buttons: [Button(id: "manage", label: "Manage", style: "primary")])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "You accepted", answerSecond: "You’re a co-host.", answerTone: "yes",
                         buttons: [Button(id: "manage", label: "Manage", style: "primary")])
        case "declined":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: "\(guest.isEmpty ? "They" : guest) declined", answerSecond: nil, answerTone: "no", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "You declined", answerSecond: nil, answerTone: "no", buttons: [])
        case "withdrawn":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: "You took back this invitation", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "\(host.isEmpty ? "The organizer" : host) took back this invitation", answerSecond: nil, answerTone: "off", buttons: [])
        case "denied":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: "You didn’t approve this", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "\(host.isEmpty ? "The organizer" : host) didn’t approve this", answerSecond: nil, answerTone: "off", buttons: [])
        case "taken_off":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: "You took \(guest.isEmpty ? "them" : guest) off as co-host", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "\(host.isEmpty ? "The organizer" : host) took you off as co-host", answerSecond: nil, answerTone: "off", buttons: [])
        case "leave_event", "left":
            if view == .inviter {
                return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                             answer: "\(guest.isEmpty ? "They" : guest) left as co-host", answerSecond: nil, answerTone: "off", buttons: [])
            }
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "You left as co-host", answerSecond: nil, answerTone: "off", buttons: [])
        case "event_cancelled":
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: "", place: nil, cohost: nil,
                         answer: "\(card.title) was cancelled", answerSecond: nil, answerTone: "off", buttons: [])
        default:
            return Shown(band: band, kindLabel: kindLabel, title: title, dateLine: dateLine, place: card.place, cohost: cohost,
                         answer: "This invite is no longer available", answerSecond: nil, answerTone: "off", buttons: [])
        }
    }
}
