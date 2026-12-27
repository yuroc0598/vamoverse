import Foundation

public struct InviteTargetsInput: Encodable, Sendable, Equatable {
    public let playerId: String
    public init(playerId: String) { self.playerId = playerId }
}

public struct InviteTargets: Decodable, Sendable, Equatable {
    public struct Player: Decodable, Sendable, Equatable, Hashable {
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
        public var kind: String? = nil
        public var id: String { offeringId }
    }

    public struct Event: Decodable, Sendable, Equatable, Identifiable {
        public let eventId: String
        public let title: String
        public let dateText: String
        public let eligible: Bool
        public let placeText: String?
        public let priceText: String?
        public let whenText: String?
        public var id: String { eventId }
    }

    public let player: Player
    public let `private`: Private
    public let groups: [Group]
    public let events: [Event]
}

extension Call where Input == InviteTargetsInput, Output == InviteTargets { public static var listInviteTargets: Self { .init(.listInviteTargets) } }

public enum InviteOptions {
    public enum Kind: Sendable, Equatable { case privateTime, group(sessionId: String), event(eventId: String) }

    public struct Row: Sendable, Equatable, Identifiable {
        public let id: String
        public let kind: Kind
        public let title: String
        public let subtitle: String
        public var facts: String? = nil
    }

    public static let privateSubtitle = "Pick an available time"

    public static func heading(_ player: InviteTargets.Player) -> String { "Invite \(firstName(player.displayName)) to..." }

    public static func firstName(_ name: String) -> String { String(name.split(separator: " ").first ?? Substring(name)) }

    public static func who(_ player: InviteTargets.Player) -> String {
        player.isChild ? player.displayName + (player.guardianName.map { " · \($0)" } ?? "") : player.displayName
    }

    public static func availabilityTitle(_ player: InviteTargets.Player, coach: String) -> String { "Invite \(firstName(player.displayName)) · \(coach)" }

    public static func rows(_ targets: InviteTargets, hitting: Bool = false) -> [Row] {
        var rows: [Row] = []
        var seen = Set<String>()
        func append(_ row: Row) {
            guard seen.insert(row.id).inserted else { return }
            rows.append(row)
        }
        if targets.private.available { append(Row(id: "private", kind: .privateTime, title: hitting ? "Paid hitting" : "Private lesson", subtitle: privateSubtitle)) }
        for group in targets.groups where group.eligible {
            guard let sessionId = group.nextSessionId else { continue }
            append(Row(id: group.offeringId, kind: .group(sessionId: sessionId), title: group.title, subtitle: group.subtitle))
        }
        for event in targets.events where event.eligible {
            append(Row(id: event.eventId, kind: .event(eventId: event.eventId), title: event.title, subtitle: eventSubtitle(event), facts: event.placeText))
        }
        return rows
    }

    public static func eventSubtitle(_ event: InviteTargets.Event) -> String {
        [event.dateText, event.priceText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func resolveOptionId(_ options: [EventOptionView]) -> String? {
        if options.count == 1, let only = options.first { return only.id }
        return (options.first(where: { $0.seatsLeft > 0 }) ?? options.first)?.id
    }

    public static func empty(_ player: InviteTargets.Player) -> String { "Nothing to invite \(firstName(player.displayName)) to yet." }

    public static func pending(_ player: InviteTargets.Player) -> String { "Invited \(firstName(player.displayName))." }
}

public enum AlreadyInvited {
    public static func isRefusal(_ error: APIError) -> Bool {
        error.status == 409 && error.reason == "already_invited"
    }

    public static func text(playerId: String, displayName: String, selfPlayerId: String?) -> String {
        playerId == selfPlayerId ? "You're invited already." : "\(InviteOptions.firstName(displayName)) is invited already."
    }
}

public enum InviteOffering {
    public static func local(_ date: Date, timeZone id: String) -> (date: String, time: String) {
        let zone = TimeZone(identifier: id) ?? .gmt
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        return (String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0), String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0))
    }

    public static func input(slot: OpenAvailability.Slot, open: OpenAvailability, player: InviteTargets.Player, methods: [PayMethod]) -> OfferingInput {
        let start = local(slot.startsAt, timeZone: open.timezone)
        let minutes = Int((slot.endsAt.timeIntervalSince(slot.startsAt) / 60).rounded())
        let kind = open.role == "hitting" ? "hitting" : "private"
        var input = OfferingInput(
            kind: kind, title: Labels.shared.offeringKind(kind), description: nil, discipline: nil,
            audience: player.isChild ? "juniors" : "adults", capacity: 1, priceCents: slot.priceCents, methods: slot.priceCents == 0 ? [] : methods,
            cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "invite", courtId: slot.courtId, locationName: nil, locationNote: nil,
            startDate: start.date, startTime: start.time, durationMinutes: minutes, slotsPerDay: 1, repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil)
        input.forPlayerId = player.id
        return input
    }
}

public enum InviteConfirmCopy {
    public static func question(names: [String], title: String) -> String {
        "Invite \(FindCardText.andList(names)) to \(title)?"
    }

    public static func payer(player: InviteTargets.Player) -> String {
        let name = player.isChild ? firstName(player.guardianName ?? player.displayName) : firstName(player.displayName)
        return "\(name) accepts and pays."
    }

    public static func payerParents(_ name: String) -> String { "\(firstName(name)) accepts and pays." }

    public static func sendLabel(count: Int) -> String { count == 1 ? "Send invite" : "Send invites" }

    private static func firstName(_ name: String) -> String { String(name.split(separator: " ").first ?? Substring(name)) }
}

public struct InviteSent: Hashable, Sendable, Identifiable {
    public let heading: String
    public let waiting: String
    public let rows: [Row]
    public var id: String { heading + rows.map(\.value).joined() }

    public init(heading: String, waiting: String, rows: [Row]) {
        self.heading = heading; self.waiting = waiting; self.rows = rows
    }

    public struct Row: Hashable, Sendable {
        public let label: String
        public let value: String
    }

    public static let waitingText = "Waiting for a response."
    public static let done = "Done"

    public static func waiting(firstName: String, answerBy: String? = nil) -> String {
        if let answerBy, !answerBy.isEmpty { return "Waiting for \(firstName). Answer by \(answerBy)." }
        return "Waiting for \(firstName)."
    }

    public static func make(player: InviteTargets.Player, kind: String, slot: OpenAvailability.Slot, zone: String) -> InviteSent {
        var rows = [
            Row(label: "Session", value: kind == "hitting" ? "Paid hitting" : "Private lesson"),
            Row(label: "When", value: whenText(start: slot.startsAt, end: slot.endsAt, zone: zone))]
        if let court = slot.courtName, !court.isEmpty { rows.append(Row(label: "Where", value: court)) }
        rows.append(Row(label: "Price", value: slot.priceText))
        return InviteSent(heading: "Invite sent to \(player.displayName)", waiting: waiting(firstName: InviteOptions.firstName(player.guardianName ?? player.displayName)), rows: rows)
    }

    public static func makeGroup(addressee: String, sessionTitle: String, startsAtISO: String?, priceCents: Int?, fallbackWhen: String, waiting: String = waitingText) -> InviteSent {
        var rows = [Row(label: "Session", value: sessionTitle)]
        if let iso = startsAtISO, let start = ISO8601DateFormatter().date(from: iso),
           let end = Calendar(identifier: .gregorian).date(byAdding: .hour, value: 1, to: start) {
            rows.append(Row(label: "When", value: whenText(start: start, end: end, zone: TimeZone.current.identifier)))
        } else {
            rows.append(Row(label: "When", value: fallbackWhen))
        }
        if let cents = priceCents {
            rows.append(Row(label: "Price", value: VamoFormat.money(cents)))
        }
        return InviteSent(heading: "Invite sent to \(addressee)", waiting: waiting, rows: rows)
    }

    public static func makeGroup(addressee: String, sessionTitle: String, view: SessionView, waiting: String) -> InviteSent {
        var rows = [
            Row(label: "Session", value: sessionTitle),
            Row(label: "When", value: whenText(start: view.startsAt, end: view.endsAt, zone: view.timezone))]
        if let whereText = view.locationName, !whereText.isEmpty {
            rows.append(Row(label: "Where", value: whereText))
        }
        if view.priceCents > 0 {
            rows.append(Row(label: "Price", value: VamoFormat.money(view.priceCents)))
        }
        return InviteSent(heading: "Invite sent to \(addressee)", waiting: waiting, rows: rows)
    }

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
