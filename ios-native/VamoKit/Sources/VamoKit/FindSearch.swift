import Foundation

public enum FindWhat: CaseIterable, Sendable, Equatable {
    case all, privateLesson, group, hitting, camp, tournament

    public static let primary: [FindWhat] = [.all, .privateLesson, .group, .hitting]
    public static let overflow: [FindWhat] = [.camp, .tournament]
    public static let moreLabel = "More"

    public var isOverflow: Bool { Self.overflow.contains(self) }

    public static func layout(visible: Int) -> (shown: [FindWhat], more: [FindWhat]) {
        let count = min(max(visible, 1), primary.count)
        return (Array(primary.prefix(count)), Array(primary.dropFirst(count)) + overflow)
    }

    public static func moreTitle(selected: FindWhat, more: [FindWhat]) -> String { more.contains(selected) ? selected.label : moreLabel }

    public var label: String {
        switch self {
        case .all: "All"
        case .privateLesson: "Private"
        case .hitting: "Paid hitting"
        case .group: "Group"
        case .camp: "Camps"
        case .tournament: "Tournaments"
        }
    }

    public var showsPeople: Bool {
        switch self {
        case .all, .privateLesson, .hitting: true
        case .group, .camp, .tournament: false
        }
    }

    public var apiValues: [String]? {
        switch self {
        case .all: nil
        case .privateLesson: ["private"]
        case .hitting: ["hitting"]
        case .group: ["group", "semi_private"]
        case .camp: ["camp"]
        case .tournament: ["tournament"]
        }
    }
}

public enum FindAudience: String, CaseIterable, Sendable, Equatable {
    case adults, kids

    public var label: String { rawValue.capitalized }
}

public struct FindChild: Equatable, Sendable, Identifiable {
    public let id: String
    public let firstName: String
    public let photoUrl: String?

    public init(id: String, firstName: String, photoUrl: String? = nil) {
        self.id = id
        self.firstName = firstName
        self.photoUrl = photoUrl
    }
}

public struct FindViewer: Equatable, Sendable {
    public let children: [FindChild]

    public init(children: [FindChild]) { self.children = children }

    public init(family: [Player]) {
        children = family.filter(\.isJunior).map { FindChild(id: $0.id, firstName: $0.displayName.split(separator: " ").first.map(String.init) ?? $0.displayName, photoUrl: $0.photoUrl) }
    }

    public var isGuardian: Bool { !children.isEmpty }
}

public enum FindForPlayer: Equatable, Sendable {
    case selfFit
    case browse
    case player(String)
}

public struct FindSearchInput: Encodable, Sendable, Equatable {
    public let what: [String]?
    public let forPlayer: FindForPlayer
    public let matchLevel: Bool
    public let dateFrom: String?
    public let dateTo: String?
    public let timeFromMinutes: Int?
    public let timeToMinutes: Int?
    public let q: String?
    public let minPriceCents: Int?
    public let maxPriceCents: Int?
    public let audience: String?

    public static let maxQueryLength = 80

    private enum Keys: String, CodingKey { case what, forPlayerId, matchLevel, dateFrom, dateTo, timeFromMinutes, timeToMinutes, q, minPriceCents, maxPriceCents, audience }

    public init(what: [String]? = nil, forPlayer: FindForPlayer = .selfFit, matchLevel: Bool = true, dateFrom: String? = nil, dateTo: String? = nil,
                timeFromMinutes: Int? = nil, timeToMinutes: Int? = nil, q: String? = nil, minPriceCents: Int? = nil, maxPriceCents: Int? = nil, audience: String? = nil) {
        self.what = what
        self.forPlayer = forPlayer
        self.matchLevel = matchLevel
        self.dateFrom = dateFrom
        self.dateTo = dateTo
        self.timeFromMinutes = timeFromMinutes
        self.timeToMinutes = timeToMinutes
        self.q = q
        self.minPriceCents = minPriceCents
        self.maxPriceCents = maxPriceCents
        self.audience = audience
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(what, forKey: .what)
        switch forPlayer {
        case .selfFit: break
        case .browse: try c.encodeNil(forKey: .forPlayerId)
        case .player(let id): try c.encode(id, forKey: .forPlayerId)
        }
        try c.encode(matchLevel, forKey: .matchLevel)
        try c.encodeIfPresent(dateFrom, forKey: .dateFrom)
        try c.encodeIfPresent(dateTo, forKey: .dateTo)
        try c.encodeIfPresent(timeFromMinutes, forKey: .timeFromMinutes)
        try c.encodeIfPresent(timeToMinutes, forKey: .timeToMinutes)
        try c.encodeIfPresent(q, forKey: .q)
        try c.encodeIfPresent(minPriceCents, forKey: .minPriceCents)
        try c.encodeIfPresent(maxPriceCents, forKey: .maxPriceCents)
        try c.encodeIfPresent(audience, forKey: .audience)
    }
}

public struct FindFilters: Equatable, Sendable {
    public var what = FindWhat.all
    public var childId: String?
    public var forSelf = false
    public var audience: FindAudience?
    public var anyLevel = false
    public var dates: FindDateRange?
    public var times: FindTimeRange?
    public var price: FindPriceRange?

    public init() {}

    public mutating func toggleChild(_ id: String) {
        childId = childId == id ? nil : id
        forSelf = false
        anyLevel = false
    }

    public mutating func toggleSelf() {
        forSelf.toggle()
        if forSelf { childId = nil }
        anyLevel = false
    }

    public mutating func toggleAudience(_ choice: FindAudience) {
        audience = audience == choice ? nil : choice
    }

    public func activeChild(_ viewer: FindViewer) -> FindChild? {
        guard viewer.isGuardian, let childId else { return nil }
        return viewer.children.first { $0.id == childId }
    }

    public func levelLabel(_ viewer: FindViewer) -> String? {
        if viewer.isGuardian {
            if let child = activeChild(viewer) { return "\(child.firstName)’s level" }
            return forSelf ? "My level" : nil
        }
        return "Your level"
    }

    public func matchesLevel(_ viewer: FindViewer) -> Bool {
        if viewer.isGuardian { return (activeChild(viewer) != nil || forSelf) && !anyLevel }
        return !anyLevel
    }

    public var hasFilters: Bool { what != .all || childId != nil || audience != nil || anyLevel || dates != nil || times != nil || price != nil }

    public func activeFilterCount(viewer: FindViewer) -> Int {
        let forCount = (viewer.isGuardian ? (childId != nil || forSelf) : audience != nil) ? 1 : 0
        let levelCount = (!anyLevel && !viewer.isGuardian) ? 1 : 0
        return forCount + levelCount + (dates == nil ? 0 : 1) + (times == nil ? 0 : 1) + (price == nil ? 0 : 1)
    }

    public mutating func setPrice(low: Int, high: Int) { price = FindPriceRange.active(low: low, high: high) }

    public mutating func resetPrice() { price = nil }

    public mutating func applyTomorrowAfternoon(today: String) {
        dates = FindDateRange.quick(.tomorrow, today: today)
        times = FindTimeRange(from: FindTimeRange.defaultFrom, to: FindTimeRange.defaultTo)
    }

    public func input(query: String, viewer: FindViewer) -> FindSearchInput {
        let text = String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(FindSearchInput.maxQueryLength))
        let forPlayer: FindForPlayer
        if viewer.isGuardian { forPlayer = activeChild(viewer).map { .player($0.id) } ?? (forSelf ? .selfFit : .browse) } else { forPlayer = .selfFit }
        return FindSearchInput(what: what.apiValues, forPlayer: forPlayer, matchLevel: matchesLevel(viewer), dateFrom: dates?.from, dateTo: dates?.to,
                               timeFromMinutes: times?.fromMinutes, timeToMinutes: times?.toMinutes, q: text.isEmpty ? nil : text,
                               minPriceCents: price?.minPriceCents, maxPriceCents: price?.maxPriceCents, audience: viewer.isGuardian ? nil : audience?.rawValue)
    }
}

public struct FindTarget: Decodable, Sendable, Equatable {
    public let kind: String
    public let id: String
}

public struct FindSessionCard: Decodable, Sendable, Equatable, Identifiable {
    public let kind: String
    public let sessionId: String?
    public let eventId: String?
    public let title: String
    public let providerName: String
    public let whenText: String
    public let levelText: String?
    public let kidsOnly: Bool
    public let booked: Bool
    public let spotsText: String?
    public let priceText: String
    public let needsOk: String?
    public let link: String
    public let lessonKind: String?
    public let typeText: String?
    public let providerSlug: String?
    public let providerPhotoUrl: String?
    public let rangeText: String?
    public let capacity: Int?
    public let weekly: Bool?
    public let dayCount: Int?
    public let availability: String?
    public let occurrenceText: String?
    public let target: FindTarget?
    public let startsAt: String?
    public let endsAt: String?
    public let timezone: String?

    private enum Keys: String, CodingKey {
        case kind, sessionId, eventId, title, providerName, whenText, levelText, kidsOnly, booked, spotsText, priceText, needsOk, link
        case lessonKind, typeText, providerSlug, providerPhotoUrl, rangeText, capacity, weekly, dayCount, availability, occurrenceText, target
        case startsAt, endsAt, timezone
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        kind = try c.decode(String.self, forKey: .kind)
        sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId)
        eventId = try c.decodeIfPresent(String.self, forKey: .eventId)
        title = try c.decode(String.self, forKey: .title)
        providerName = try c.decode(String.self, forKey: .providerName)
        whenText = try c.decode(String.self, forKey: .whenText)
        levelText = try c.decodeIfPresent(String.self, forKey: .levelText)
        kidsOnly = try c.decode(Bool.self, forKey: .kidsOnly)
        booked = (try? c.decodeIfPresent(Bool.self, forKey: .booked)) ?? false
        spotsText = try c.decodeIfPresent(String.self, forKey: .spotsText)
        priceText = try c.decode(String.self, forKey: .priceText)
        needsOk = try c.decodeIfPresent(String.self, forKey: .needsOk)
        link = try c.decode(String.self, forKey: .link)
        lessonKind = (try? c.decodeIfPresent(String.self, forKey: .lessonKind)) ?? nil
        typeText = (try? c.decodeIfPresent(String.self, forKey: .typeText)) ?? nil
        providerSlug = (try? c.decodeIfPresent(String.self, forKey: .providerSlug)) ?? nil
        providerPhotoUrl = (try? c.decodeIfPresent(String.self, forKey: .providerPhotoUrl)) ?? nil
        rangeText = (try? c.decodeIfPresent(String.self, forKey: .rangeText)) ?? nil
        capacity = (try? c.decodeIfPresent(Int.self, forKey: .capacity)) ?? nil
        weekly = (try? c.decodeIfPresent(Bool.self, forKey: .weekly)) ?? nil
        dayCount = (try? c.decodeIfPresent(Int.self, forKey: .dayCount)) ?? nil
        availability = (try? c.decodeIfPresent(String.self, forKey: .availability)) ?? nil
        occurrenceText = (try? c.decodeIfPresent(String.self, forKey: .occurrenceText)) ?? nil
        target = (try? c.decodeIfPresent(FindTarget.self, forKey: .target)) ?? nil
        startsAt = (try? c.decodeIfPresent(String.self, forKey: .startsAt)) ?? nil
        endsAt = (try? c.decodeIfPresent(String.self, forKey: .endsAt)) ?? nil
        timezone = (try? c.decodeIfPresent(String.self, forKey: .timezone)) ?? nil
    }

    public var id: String { target.map { "\($0.kind):\($0.id)" } ?? sessionId.map { "session:\($0)" } ?? eventId.map { "event:\($0)" } ?? link }
}

public struct FindPersonCard: Decodable, Sendable, Equatable, Identifiable {
    public let providerId: String
    public let slug: String
    public let name: String
    public let photoUrl: String?
    public let roleLabel: String
    public let rating: String?
    public let area: String?
    public let fromText: String?
    public let nextOpenText: String?

    public var id: String { providerId }
}

public struct FindLevelNote: Decodable, Sendable, Equatable {
    public let forName: String
    public let text: String?
}

public struct FindSearchResult: Decodable, Sendable, Equatable {
    public let level: FindLevelNote?
    public let people: [FindPersonCard]
    public let sessions: [FindSessionCard]

    public var isEmpty: Bool { people.isEmpty && sessions.isEmpty }

    public var hasNoSessions: Bool { sessions.isEmpty }
}

extension Command where Input == FindSearchInput, Output == FindSearchResult {
    public static var findSearch: Self { .init("find.search") }
}

public enum FindCardText {
    public static func typeLine(_ card: FindSessionCard) -> String? {
        if let typeText = card.typeText, !typeText.isEmpty { return typeText }
        switch card.kind {
        case "tournament": return "Tournament"
        case "camp":
            guard let days = card.dayCount, days >= 1 else { return "Camp" }
            return "Camp · \(days == 1 ? "1 day" : "\(days) days")"
        default: break
        }
        switch card.lessonKind {
        case "private": return "Private lesson · 1 player"
        case "hitting": return "Paid hitting · 1 player"
        case "group", "semi_private":
            let weekly = card.weekly == true ? " · weekly" : ""
            guard let capacity = card.capacity, capacity >= 2 else { return "Group lesson\(weekly)" }
            return "Group lesson\(weekly) · \(capacity == 2 ? "2 players" : "up to \(capacity) players")"
        default: return nil
        }
    }

    public struct Lines: Equatable, Sendable {
        public let title: String
        public let type: String?
        public let facts: String
        public let extra: String?
        public let needsOk: String?
        public let kidsOnly: Bool
    }

    public static let available = "Available"

    private static func join(_ parts: [String?]) -> String {
        parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func whenText(_ card: FindSessionCard) -> String {
        for candidate in [card.occurrenceText, card.rangeText] {
            if let candidate, !candidate.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return candidate }
        }
        return card.whenText
    }

    public static func lines(_ card: FindSessionCard) -> Lines {
        let slot = card.lessonKind == "private" || card.lessonKind == "hitting"
        let when = whenText(card)
        if slot {
            return Lines(title: card.providerName, type: typeLine(card), facts: join([when, card.priceText]),
                         extra: nil, needsOk: card.needsOk, kidsOnly: card.kidsOnly)
        }
        let extra = join([card.providerName, card.priceText])
        return Lines(title: card.title, type: typeLine(card), facts: join([when, card.levelText]), extra: extra.isEmpty ? nil : extra, needsOk: card.needsOk, kidsOnly: card.kidsOnly)
    }

    public static func whenLine(_ card: FindSessionCard) -> String {
        [whenText(card), card.levelText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func detailLine(_ card: FindSessionCard) -> String {
        [card.providerName, card.spotsText, card.priceText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func status(_ card: FindSessionCard) -> String? {
        if card.booked { return "Booked" }
        if card.lessonKind == "private" || card.lessonKind == "hitting" {
            return card.availability == "waitlist" ? card.spotsText : available
        }
        return card.spotsText
    }

    public static func timeLines(_ card: FindSessionCard) -> [String] {
        FindCardTime.lines(startsAt: card.startsAt, endsAt: card.endsAt, timeZone: card.timezone)
    }

    public static func personTypeLine(_ person: FindPersonCard) -> String {
        [person.roleLabel, person.area].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    public static func personDetailLine(_ person: FindPersonCard) -> String? {
        let line = [person.rating, person.nextOpenText, person.fromText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        return line.isEmpty ? nil : line
    }
}

public enum FindCardTime {
    private static func instant(_ value: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        for format in ["yyyy-MM-dd'T'HH:mm:ss.SSSXXXXX", "yyyy-MM-dd'T'HH:mm:ssXXXXX"] {
            formatter.dateFormat = format
            if let date = formatter.date(from: value) { return date }
        }
        return nil
    }

    private static func clock(_ date: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        var hour = parts.hour ?? 0
        let minute = parts.minute ?? 0
        let suffix = hour >= 12 ? "PM" : "AM"
        hour = hour % 12 == 0 ? 12 : hour % 12
        return minute == 0 ? "\(hour) \(suffix)" : "\(hour):\(minute < 10 ? "0" : "")\(minute) \(suffix)"
    }

    public static func lines(startsAt: String?, endsAt: String?, timeZone: String?) -> [String] {
        let zone = (timeZone.flatMap(TimeZone.init(identifier:)) ) ?? .current
        guard let start = startsAt.flatMap(instant) else { return [] }
        let first = clock(start, timeZone: zone)
        guard let end = endsAt.flatMap(instant), end != start else { return [first] }
        let second = clock(end, timeZone: zone)
        return second == first ? [first] : [first, second]
    }
}

public enum FindRoute {
    public static func session(_ card: FindSessionCard) -> AppLink? {
        if let target = card.target {
            guard FindSafe.isID(target.id) else { return nil }
            switch target.kind {
            case "session": return .session(id: target.id)
            case "event": return .event(id: target.id)
            default: return nil
            }
        }
        if card.kind == "session", let id = card.sessionId { return .session(id: id) }
        if card.kind == "camp" || card.kind == "tournament", let id = card.eventId { return .event(id: id) }
        return nil
    }

    public static func person(_ person: FindPersonCard) -> AppLink? {
        person.slug.isEmpty ? nil : .provider(slug: person.slug)
    }
}

public struct FindLoad<Value: Sendable & Equatable>: Sendable, Equatable {
    public enum Phase: Sendable, Equatable {
        case loading
        case loaded(Value)
        case failed(String)
    }

    public struct Ticket: Sendable, Equatable {
        let sequence: Int
        let scope: ReadScope
    }

    public private(set) var phase = Phase.loading
    public private(set) var scope: ReadScope?
    private var gate = LatestReadGate()

    public init() {}

    public func phase(for current: ReadScope) -> Phase {
        guard let scope, ReadScope.accepts(ticket: scope, current: current) else { return .loading }
        return phase
    }

    public mutating func begin(scope: ReadScope) -> Ticket {
        phase = .loading
        self.scope = scope
        return Ticket(sequence: gate.begin(), scope: scope)
    }

    @discardableResult
    public mutating func accept(_ value: Value, ticket: Ticket, current: ReadScope) -> Bool {
        guard admits(ticket, current) else { return false }
        phase = .loaded(value)
        return true
    }

    @discardableResult
    public mutating func fail(_ message: String, ticket: Ticket, current: ReadScope) -> Bool {
        guard admits(ticket, current) else { return false }
        phase = .failed(message)
        return true
    }

    private func admits(_ ticket: Ticket, _ current: ReadScope) -> Bool {
        gate.isNewest(ticket.sequence) && ReadScope.accepts(ticket: ticket.scope, current: current)
    }
}
