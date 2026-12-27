import Foundation

public struct AvailabilityOpenInput: Encodable, Sendable, Equatable {
    public let slug: String
    public let role: String?
    public let from: String?
    public let days: Int?
    public let forPlayerId: String?

    public init(slug: String, role: String? = nil, from: String? = nil, days: Int? = nil, forPlayerId: String? = nil) {
        self.slug = slug; self.role = role; self.from = from; self.days = days; self.forPlayerId = forPlayerId
    }
}

public struct SlotQuoteInput: Encodable, Sendable, Equatable {
    public let slotToken: String

    public init(slotToken: String) { self.slotToken = slotToken }
}

public struct SlotQuote: Decodable, Sendable, Equatable {
    public let priceCents: Int
    public let payOptions: [PayOption]
    public let suggestedMethod: PayMethod?
    public let credits: Int
    public let bookable: Bool
    public let howToPay: HowToPay?
    public let terms: JoinQuoteTerms?
    public let termsVersion: String?
}

/// 409 terms_changed on bookTime: the coach changed the late fee or window mid-page.
public struct TermsChangedConflict: Decodable, Sendable, Equatable {
    public let lines: [String]
    public let termsVersion: String?
}

public enum SlotCancelCopy: Sendable {
    public static func sentence(sentences: [String: String]?, method: String?, kidFirstName: String?) -> String? {
        guard let method, let server = sentences?[method] else { return nil }
        if let kid = kidFirstName {
            return "\(server) \(kid) has no login. Only you can change or cancel this booking."
        }
        return server
    }
}

public enum BookFollowUp: Sendable, Equatable {
    case link(AppLink)
    case checkout(url: URL, bookingId: String, link: AppLink, viewer: String?)

    public static func decide(checkoutUrl: URL?, link: AppLink, viewer: String?) -> BookFollowUp {
        if let url = checkoutUrl, case .booking(let bookingId, _) = link { return .checkout(url: url, bookingId: bookingId, link: link, viewer: viewer) }
        return .link(link)
    }

    public static func flush(confirming: OpenAvailability.Slot?, pending: BookFollowUp?) -> BookFollowUp? {
        confirming == nil ? pending : nil
    }
}

public struct BookTimeInput: Encodable, Sendable, Equatable {
    public let slotToken: String
    public let playerId: String?
    public let useCredit: Bool?
    public let method: PayMethod?
    public let requestId: String?
    public let termsVersion: String?

    public init(slotToken: String, playerId: String? = nil, useCredit: Bool? = nil, method: PayMethod? = nil, requestId: String? = nil, termsVersion: String? = nil) {
        self.slotToken = slotToken; self.playerId = playerId; self.useCredit = useCredit; self.method = method; self.requestId = requestId; self.termsVersion = termsVersion
    }
}

public struct OpenAvailability: Decodable, Sendable, Equatable {
    public struct Provider: Decodable, Sendable, Equatable {
        public let slug: String
        public let name: String
        public let photoUrl: String?
    }

    public struct CanBook: Decodable, Sendable, Equatable {
        public let ok: Bool
        public let reason: String?
    }

    public struct Slot: Decodable, Sendable, Equatable, Hashable, Identifiable {
        public let slotToken: String
        public let startsAt: Date
        public let endsAt: Date
        public let courtId: String?
        public let courtName: String?
        public let priceCents: Int
        public let priceText: String
        public var id: String { slotToken }

        public init(slotToken: String, startsAt: Date, endsAt: Date, courtId: String? = nil, courtName: String? = nil, priceCents: Int, priceText: String) {
            self.courtId = courtId; self.slotToken = slotToken; self.startsAt = startsAt; self.endsAt = endsAt; self.courtName = courtName; self.priceCents = priceCents; self.priceText = priceText
        }
    }

    public struct Day: Decodable, Sendable, Equatable, Identifiable {
        public let date: String
        public let slots: [Slot]
        public var id: String { date }

        public init(date: String, slots: [Slot]) { self.date = date; self.slots = slots }
    }

    public let provider: Provider
    public let role: String?
    public let timezone: String
    public let today: String
    public let lengthMinutes: Int?
    public let priceCents: Int?
    public let priceText: String?
    public let canBook: CanBook
    public let days: [Day]
    public let nextAvailableDate: String?
}

extension Call where Input == AvailabilityOpenInput, Output == OpenAvailability {
    public static var listOpenTimes: Self { .init(.listOpenTimes) }
}

extension Call where Input == BookTimeInput, Output == BookingCreated {
    public static var bookOpenTime: Self { .init(.bookOpenTime) }
}

public protocol AvailabilityBookTransport: Sendable {
    func open(_ input: AvailabilityOpenInput) async throws(APIError) -> OpenAvailability
    func bookTime(_ input: BookTimeInput) async throws(APIError) -> BookingCreated
}

public struct LiveAvailabilityBookTransport: AvailabilityBookTransport {
    private let api: APIClient

    public init(api: APIClient) { self.api = api }

    public func open(_ input: AvailabilityOpenInput) async throws(APIError) -> OpenAvailability { try await api.run(.listOpenTimes, input) }

    public func bookTime(_ input: BookTimeInput) async throws(APIError) -> BookingCreated { try await api.run(.bookOpenTime, input) }
}

public enum AvailabilityBook {
    public static let emptyDay = "No open times this day."
    public static let screenTitle = "Availability"
    public static let stripDays = 42

    public struct StripDay: Identifiable, Equatable, Sendable {
        public let date: String
        public let weekday: String
        public let dayNumber: Int
        public let isToday: Bool
        public var id: String { date }
        public var topLabel: String { isToday ? "Today" : weekday }
    }

    public struct NextAvailable: Equatable, Sendable {
        public let date: String
        public let label: String
    }

    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    public static func weekday(of date: String) -> String? {
        guard let parts = CivilDate.parse(date) else { return nil }
        let serial = StrictInstant.daysFromCivil(year: parts.year, month: parts.month, day: parts.day)
        return weekdays[((serial + 4) % 7 + 7) % 7]
    }

    public static func strip(_ open: OpenAvailability) -> [StripDay] {
        let dates = (0..<stripDays).compactMap { CivilDate.add(open.today, days: $0) }
        return dates.compactMap { date in
            guard let parts = CivilDate.parse(date), let weekday = weekday(of: date) else { return nil }
            return StripDay(date: date, weekday: weekday, dayNumber: parts.day, isToday: date == open.today)
        }
    }

    public static func slots(_ open: OpenAvailability, on date: String) -> [OpenAvailability.Slot] {
        (open.days.first { $0.date == date }?.slots ?? []).sorted { $0.startsAt < $1.startsAt }
    }

    public static func sameSlot(as slot: OpenAvailability.Slot, in open: OpenAvailability) -> OpenAvailability.Slot? {
        guard open.canBook.ok else { return slot }
        return open.days.flatMap(\.slots).first { $0.startsAt == slot.startsAt && $0.endsAt == slot.endsAt && $0.courtId == slot.courtId }
    }

    /// Render-time today rule: cached payloads keep past slots, so today drops
    /// everything before the first bookable wall time. Other days pass through.
    public static func liveSlots(_ open: OpenAvailability, on date: String, now: Date) -> [OpenAvailability.Slot] {
        let daySlots = slots(open, on: date)
        guard date == open.today else { return daySlots }
        let cutoff = GridLiveness.cutoff(after: now, timeZoneId: open.timezone)
        return daySlots.filter { $0.startsAt >= cutoff }
    }

    public static func heading(_ date: String, today: String) -> String {
        guard let parts = CivilDate.parse(date), let weekday = weekday(of: date) else { return date }
        let text = "\(weekday), \(months[parts.month - 1]) \(parts.day)"
        return date == today ? "Today · \(text)" : text
    }

    public static func slotRow(_ slot: OpenAvailability.Slot, zone: String) -> String {
        let minutes = Int((slot.endsAt.timeIntervalSince(slot.startsAt) / 60).rounded())
        return "\(VamoFormat.time(slot.startsAt, timeZone: zone)) · \(minutes) min · \(slot.priceText)"
    }

    public static func next(_ open: OpenAvailability, selected: String, now: Date) -> NextAvailable? {
        guard liveSlots(open, on: selected, now: now).isEmpty, let date = open.nextAvailableDate, date != selected, let parts = CivilDate.parse(date), let weekday = weekday(of: date) else { return nil }
        return NextAvailable(date: date, label: "Next available · \(weekday), \(months[parts.month - 1]) \(parts.day)")
    }

    public static func conflictNextDate(_ error: APIError) -> String? {
        error.reason == "time_unavailable" ? error.detail("nextAvailableDate") : nil
    }

    public static func bookable(_ open: OpenAvailability) -> Bool { open.canBook.ok }
}

public enum ProviderBookEntry {
    public static let label = "Book"
    public static let inlineTimeKinds: Set<String> = ["private", "hitting"]

    public static func role(offersCoaching: Bool, offersHitting: Bool) -> String? {
        offersCoaching ? "private" : (offersHitting ? "hitting" : nil)
    }

    public static func shows(isSelf: Bool, offersCoaching: Bool, offersHitting: Bool) -> Bool {
        !isSelf && role(offersCoaching: offersCoaching, offersHitting: offersHitting) != nil
    }

    public static func inlineSessions(_ sessions: [SessionView]) -> [SessionView] {
        sessions.filter { !inlineTimeKinds.contains($0.kind) }
    }
}
