import Foundation

public struct CoachTodo: Decodable, Sendable, Equatable {
    public struct Row: Decodable, Sendable, Equatable, Identifiable {
        public let kind: String
        public let text: String
        public let actionLabel: String?
        public let href: String
        public let bookingId: String?
        public let registrationId: String?
        public let sessionId: String?
        public let eventId: String?
        public var id: String { "\(kind)-\(bookingId ?? registrationId ?? sessionId ?? eventId ?? href)" }
    }
    public let title: String
    public let rows: [Row]
}

extension Call where Input == NoInput, Output == CoachTodo? { public static var getCoachTodo: Self { .init(.getCoachTodo) } }

public struct CoachNav: Decodable, Sendable, Equatable {
    public struct Tab: Decodable, Sendable, Equatable, Hashable {
        public let key: String
        public let label: String
        public let badge: Int?
    }

    public struct Item: Decodable, Sendable, Equatable, Hashable {
        public let key: String
        public let label: String
    }

    public let tabs: [Tab]
    public let add: [Item]
    public let menu: [Item]
    public let today: String
    public let moneyNotice: String?
}

public struct CalendarItem: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public struct Link: Decodable, Sendable, Equatable, Hashable {
        public let sessionId: String?
        public let eventId: String?
        public let dayId: String?
        public let bookingId: String?
        public let registrationId: String?
    }

    public let id: String
    public let kind: String
    public let kindLabel: String
    public var offeringKind: String? = nil
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
    public let timeText: String
    public let place: String?
    public let who: String?
    public let dayText: String?
    public let notPaid: String?
    public var payTag: PayTag? = nil
    public var photoUrl: String? = nil
    public let alerts: [String]
    public let open: Bool
    public let cancelled: Bool
    public let statusLabel: String?
    public let link: Link
    public var side: String? = nil
    public var state: String? = nil
    public var pendingMove: CalendarPendingMove? = nil
}

public struct PayTag: Decodable, Sendable, Equatable, Hashable {
    public let kind: String
    public let text: String
}

public struct CalendarBlock: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let note: String?
    public let startsAt: Date
    public let endsAt: Date
    public let timeText: String
    public let weekly: Bool
    public let repeatText: String?
}

public struct CalendarDay: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public let date: String
    public let title: String
    public let isToday: Bool
    public let canAdd: Bool?
    public let addStart: ProviderSettings.DefaultStart?
    public let emptyText: String
    public let items: [CalendarItem]
    public let blocks: [CalendarBlock]?
    public var id: String { date }

    private enum Keys: String, CodingKey { case date, title, isToday, canAdd, addStart, emptyText, items, blocks }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        date = try c.decode(String.self, forKey: .date)
        title = try c.decode(String.self, forKey: .title)
        isToday = try c.decode(Bool.self, forKey: .isToday)
        canAdd = try c.decodeIfPresent(Bool.self, forKey: .canAdd)
        addStart = try c.decodeIfPresent(ProviderSettings.DefaultStart.self, forKey: .addStart)
        emptyText = try c.decode(String.self, forKey: .emptyText)
        items = try c.decode([CalendarItem].self, forKey: .items)
        blocks = (try? c.decodeIfPresent([CalendarBlock].self, forKey: .blocks)) ?? nil
    }
}

public struct CalendarDays: Decodable, Sendable, Equatable {
    public let timezone: String
    public let today: String
    public let title: String
    public let days: [CalendarDay]
    public var scopes: [CalendarScopeOption]? = nil

    public var carriesSides: Bool { scopes != nil || days.contains { $0.items.contains { $0.side != nil } } }
}

public struct CalendarWeek: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public let start: String
    public let end: String
    public let title: String
    public let hours: String?
    public let counts: String?
    public let events: String?
    public let notBooked: String?
    public let emptyText: String?
    public var id: String { start }
}

public struct CalendarWeeks: Decodable, Sendable, Equatable {
    public let weeks: [CalendarWeek]
}

public struct OfferingSummary: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let kind: String
    public let kindLabel: String
    public let summary: String
    public let seriesText: String?
    public let statusLabel: String?
}

public struct CalendarItemsDay: Decodable, Sendable, Equatable, Hashable, Identifiable {
    public let date: String
    public let title: String
    public let items: [CalendarItem]
    public var id: String { date }
}

public struct OfferingsTab: Decodable, Sendable, Equatable {
    public let upcoming: [CalendarItemsDay]
    public let offerings: [OfferingSummary]
    public let upcomingEmpty: String
    public let offeringsEmpty: String?
    public let emptyText: String?
    public let addLabel: String
}

public struct DateRangeInput: Encodable, Sendable {
    public let from: String
    public let to: String
    public init(from: String, to: String) { self.from = from; self.to = to }
}

public struct CalendarWeeksInput: Encodable, Sendable {
    public let from: String
    public let count: Int
    public let weekStart: Int
    public init(from: String, count: Int, weekStart: Int) { self.from = from; self.count = count; self.weekStart = weekStart }
}

public struct OfferingsTabInput: Encodable, Sendable {
    public let kind: String
    public let schedule: String
    public init(kind: String, schedule: String) { self.kind = kind; self.schedule = schedule }
}

extension Call where Input == NoInput, Output == CoachNav { public static var getCoachNav: Self { .init(.getCoachNav) } }
extension Call where Input == DateRangeInput, Output == CalendarDays { public static var getCoachDays: Self { .init(.getCoachDays) } }
extension Call where Input == CalendarWeeksInput, Output == CalendarWeeks { public static var getCoachWeeks: Self { .init(.getCoachWeeks) } }
extension Call where Input == OfferingsTabInput, Output == OfferingsTab { public static var getOfferingsOverview: Self { .init(.getOfferingsOverview) } }

extension CalendarItem.Link {
    /// Day, Week and Month routing: a session opens its page, a family's
    /// registration opens the registration, and a coach's own event day
    /// (camp or tournament) opens Event details through the day id.
    public func appLink() -> AppLink? {
        if let id = sessionId { return .manageSession(id: id) }
        if let id = registrationId { return .registration(id: id, token: nil) }
        if eventId != nil, let dayId = dayId { return .manageSession(id: dayId) }
        if let id = bookingId { return .booking(id: id, token: nil) }
        return nil
    }

    /// List routing for a coach's event day: Event details through the day id.
    public func agendaDayRoute() -> AppLink? {
        guard eventId != nil, let id = dayId ?? sessionId else { return nil }
        return .manageSession(id: id)
    }
}
