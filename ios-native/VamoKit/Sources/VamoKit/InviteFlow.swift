import Foundation

/// Coach Invite (UX6.1 slice D2): `invites.targets` (Web engineer's provider read) decides the options; a private time is created with the
/// existing `offerings.create` (BE1 decision), an existing group session with `bookings.addPlayer`.
public struct InviteTargetsInput: Encodable, Sendable, Equatable {
    public let playerId: String
    public init(playerId: String) { self.playerId = playerId }
}

public struct InviteTargets: Decodable, Sendable, Equatable {
    public struct Player: Decodable, Sendable, Equatable {
        public let id: String
        public let displayName: String
        public let isChild: Bool
        public let guardianName: String?
    }

    public struct Private: Decodable, Sendable, Equatable {
        public let available: Bool
        public let reason: String?
        public let lengthMinutes: Int?
        public let priceText: String?
    }

    public struct Group: Decodable, Sendable, Equatable, Identifiable {
        public let offeringId: String
        public let title: String
        public let subtitle: String
        public let nextSessionId: String?
        public let nextStartsAt: Date?
        public let eligible: Bool
        public var id: String { offeringId }
    }

    public struct Event: Decodable, Sendable, Equatable, Identifiable {
        public let eventId: String
        public let title: String
        public let dateText: String
        public let eligible: Bool
        public var id: String { eventId }
    }

    public let player: Player
    public let `private`: Private
    public let groups: [Group]
    public let events: [Event]
}

extension Command where Input == InviteTargetsInput, Output == InviteTargets {
    public static var invitesTargets: Self { .init("invites.targets") }
}

public enum InviteOptions {
    public enum Kind: Sendable, Equatable { case privateTime, group(sessionId: String), event(eventId: String) }

    public struct Row: Sendable, Equatable, Identifiable {
        public let id: String
        public let kind: Kind
        public let title: String
        public let subtitle: String
    }

    public static let privateSubtitle = "Pick an available time"

    public static func heading(_ player: InviteTargets.Player) -> String { "Invite \(firstName(player.displayName)) to..." }

    public static func firstName(_ name: String) -> String { String(name.split(separator: " ").first ?? Substring(name)) }

    public static func availabilityTitle(_ player: InviteTargets.Player, coach: String) -> String { "Invite \(firstName(player.displayName)) · \(coach)" }

    /// Eligible options only, in the approved order: the private lesson, then groups with a next session, then events. Events are listed
    /// but open the existing sign-up link flow (no seat is reserved), so they carry no direct action here.
    public static func rows(_ targets: InviteTargets) -> [Row] {
        var rows: [Row] = []
        if targets.private.available { rows.append(Row(id: "private", kind: .privateTime, title: "Private lesson", subtitle: privateSubtitle)) }
        for group in targets.groups where group.eligible {
            guard let sessionId = group.nextSessionId else { continue }
            rows.append(Row(id: group.offeringId, kind: .group(sessionId: sessionId), title: group.title, subtitle: group.subtitle))
        }
        return rows
    }

    public static func empty(_ player: InviteTargets.Player) -> String { "Nothing to invite \(firstName(player.displayName)) to yet." }

    public static func pending(_ player: InviteTargets.Player) -> String { "Invited \(firstName(player.displayName))." }
}

public enum InviteOffering {
    /// Provider-local calendar date and 24-hour time for a slot, exactly the strings `offerings.create` expects.
    public static func local(_ date: Date, timeZone id: String) -> (date: String, time: String) {
        let zone = TimeZone(identifier: id) ?? .gmt
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        return (String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0), String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0))
    }

    /// The private invite built from the very slot the coach saw: same start, length, price and court; one seat, invite-only, for that player.
    public static func input(slot: OpenAvailability.Slot, open: OpenAvailability, player: InviteTargets.Player, methods: [PayMethod]) -> OfferingInput {
        let start = local(slot.startsAt, timeZone: open.timezone)
        let minutes = Int((slot.endsAt.timeIntervalSince(slot.startsAt) / 60).rounded())
        let kind = open.role == "hitting" ? "hitting" : "private"
        var input = OfferingInput(
            kind: kind, title: Labels.shared.offeringKind(kind), description: nil, discipline: nil,
            audience: player.isChild ? "juniors" : "adults", capacity: 1, priceCents: slot.priceCents, methods: slot.priceCents == 0 ? [] : methods,
            cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "invite", courtId: slot.courtId, locationName: nil, locationNote: nil,
            startDate: start.date, startTime: start.time, durationMinutes: minutes, slotsPerDay: 1, repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil)
        input.playerId = player.id
        return input
    }
}

/// The "Invite sent" confirmation (frame 129) for a private time created by the coach: pending semantics, the facts the coach just chose.
public struct InviteSent: Hashable, Sendable, Identifiable {
    public let heading: String
    public let waiting: String
    public let rows: [Row]
    public var id: String { heading + rows.map(\.value).joined() }

    public struct Row: Hashable, Sendable {
        public let label: String
        public let value: String
    }

    public static let waitingText = "Waiting for a response."
    public static let done = "Done"

    public static func make(player: InviteTargets.Player, kind: String, slot: OpenAvailability.Slot, zone: String) -> InviteSent {
        InviteSent(heading: "Invite sent to \(player.displayName)", waiting: waitingText, rows: [
            Row(label: "Session", value: kind == "hitting" ? "Paid hitting" : "Private lesson"),
            Row(label: "When", value: whenText(start: slot.startsAt, end: slot.endsAt, zone: zone)),
            Row(label: "Price", value: slot.priceText)])
    }

    /// "Tue, Dec 1 · 3–4 PM" in the provider zone; the meridiem is shared when both ends agree, whole hours drop the minutes.
    public static func whenText(start: Date, end: Date, zone: String) -> String {
        let tz = TimeZone(identifier: zone) ?? .gmt
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = tz
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.calendar = calendar
        day.timeZone = tz
        day.dateFormat = "EEE, MMM d"
        func parts(_ date: Date) -> (clock: String, meridiem: String) {
            let c = calendar.dateComponents([.hour, .minute], from: date)
            let hour = c.hour ?? 0
            let h12 = hour % 12 == 0 ? 12 : hour % 12
            let minute = c.minute ?? 0
            return (minute == 0 ? "\(h12)" : String(format: "%d:%02d", h12, minute), hour < 12 ? "AM" : "PM")
        }
        let a = parts(start), b = parts(end)
        let range = a.meridiem == b.meridiem ? "\(a.clock)–\(b.clock) \(b.meridiem)" : "\(a.clock) \(a.meridiem)–\(b.clock) \(b.meridiem)"
        return "\(day.string(from: start)) · \(range)"
    }
}
