import Foundation

public struct CalendarListInput: Encodable, Sendable, Equatable {
    public let from: String
    public let to: String
    public let timezone: String?

    public init(from: String, to: String, timezone: String?) {
        self.from = from
        self.to = to
        self.timezone = timezone
    }
}

public struct CalendarChip: Decodable, Sendable, Equatable {
    public let key: String
    public let label: String
    public let color: Int?
    public let photoUrl: String?

    public init(key: String, label: String, color: Int?, photoUrl: String? = nil) {
        self.key = key
        self.label = label
        self.color = color
        self.photoUrl = photoUrl
    }
}

public struct CalendarWhose: Decodable, Sendable, Equatable {
    public let key: String
    public let label: String
    public let color: Int

    public init(key: String, label: String, color: Int) {
        self.key = key
        self.label = label
        self.color = color
    }
}

public struct CalendarTag: Decodable, Sendable, Equatable {
    public let key: String
    public let label: String
}

public struct CalendarListSeries: Decodable, Sendable, Equatable {
    public let count: Int
    public let startDate: String
    public let endDate: String
    public let label: String
    public let totalPriceCents: Int
    public let priceText: String
    public let firstBookingId: String
    public let offeringId: String

    public var priced: Bool { totalPriceCents > 0 }
}

public struct CalendarListLink: Decodable, Sendable, Equatable {
    public let sessionId: String?
    public let eventId: String?
    public let dayId: String?
    public let bookingId: String?
    public let registrationId: String?
}

extension CalendarListLink {
    /// List routing for a coach's event day: Event details through the day id.
    public func agendaDayRoute() -> AppLink? {
        guard eventId != nil, let id = dayId ?? sessionId else { return nil }
        return .manageSession(id: id)
    }
}

public struct PendingMoveCounts: Decodable, Sendable, Equatable, Hashable {
    public var accepted: Int? = nil
    public var declined: Int? = nil
    public var pending: Int? = nil
    public var total: Int? = nil
}

public struct CalendarPendingMove: Decodable, Sendable, Equatable, Hashable {
    public var changeId: String? = nil
    public var version: String? = nil
    public var which: String? = nil
    public var changes: [String]? = nil
    public var newStartsAt: Date? = nil
    public var newEndsAt: Date? = nil
    public var newPlace: String? = nil
    public var answerBy: Date? = nil
    public var yourTurn: Bool? = nil
    public var waitingFor: String? = nil
    public var counts: PendingMoveCounts? = nil

    public var hasTimeChange: Bool { changes?.contains("time") ?? false }
    public var isNewTime: Bool { which == "new" }
}

public enum PendingMoveCopy {
    public static func whichLabel(_ which: String?) -> String { which == "new" ? "New time" : "Current time" }
    public static func whichWord(_ which: String?) -> String { which == "new" ? "new time" : "current" }

    public static func answerWord(_ move: CalendarPendingMove) -> String? {
        if move.yourTurn == true { return "Answer needed" }
        if let name = move.waitingFor, !name.isEmpty { return "Waiting for \(name)" }
        if let counts = move.counts, let accepted = counts.accepted, let total = counts.total, total > 0 {
            return "\(accepted) of \(total) accepted"
        }
        return nil
    }

    public static func hourLabel(_ date: Date, zone: String) -> String {
        guard let timeZone = TimeZone(identifier: zone) else { return "" }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        let raw = parts.hour ?? 0
        let hour = raw % 12 == 0 ? 12 : raw % 12
        let minute = parts.minute ?? 0
        if minute == 0 { return "\(hour)" }
        return String(format: "%d:%02d", hour, minute)
    }

    public static func weekMerge(short: String, oldStart: Date, newStart: Date, zone: String) -> String {
        "\(short) \(hourLabel(oldStart, zone: zone))→\(hourLabel(newStart, zone: zone))"
    }
}

public struct CalendarListItem: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let startsAt: Date
    public let endsAt: Date
    public let timezone: String
    public let zoneNote: String?
    public let date: String
    public let title: String
    public let place: String?
    public let who: String?
    public let whose: CalendarWhose
    public let pay: CalendarTag?
    public let kindDetail: String?
    public let priceCents: Int?
    public let status: CalendarTag?
    public let clash: String?
    public let link: CalendarListLink
    public let invitees: [SessionInvitee]?
    public let series: CalendarListSeries?
    public let pendingMove: CalendarPendingMove?

    private enum Keys: String, CodingKey {
        case id, kind, startsAt, endsAt, timezone, zoneNote, date, title, place, who, whose, pay, payTag, kindDetail, priceCents, status, clash, link, invitees, series, pendingMove
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(String.self, forKey: .kind)
        startsAt = try c.decode(Date.self, forKey: .startsAt)
        endsAt = try c.decode(Date.self, forKey: .endsAt)
        timezone = try c.decode(String.self, forKey: .timezone)
        zoneNote = try c.decodeIfPresent(String.self, forKey: .zoneNote)
        date = try c.decode(String.self, forKey: .date)
        title = try c.decode(String.self, forKey: .title)
        place = try c.decodeIfPresent(String.self, forKey: .place)
        who = try c.decodeIfPresent(String.self, forKey: .who)
        whose = try c.decode(CalendarWhose.self, forKey: .whose)
        pay = try c.decodeIfPresent(CalendarTag.self, forKey: .pay)
            ?? (try c.decodeIfPresent(PayTag.self, forKey: .payTag)).map { CalendarTag(key: $0.kind, label: $0.text) }
        kindDetail = try c.decodeIfPresent(String.self, forKey: .kindDetail)
        priceCents = try c.decodeIfPresent(Int.self, forKey: .priceCents)
        status = try c.decodeIfPresent(CalendarTag.self, forKey: .status)
        clash = try c.decodeIfPresent(String.self, forKey: .clash)
        link = try c.decode(CalendarListLink.self, forKey: .link)
        invitees = try c.decodeIfPresent([SessionInvitee].self, forKey: .invitees)
        series = try c.decodeIfPresent(CalendarListSeries.self, forKey: .series)
        pendingMove = try c.decodeIfPresent(CalendarPendingMove.self, forKey: .pendingMove)
    }

    public init(id: String, kind: String, startsAt: Date, endsAt: Date, timezone: String, zoneNote: String? = nil, date: String, title: String, place: String? = nil,
                who: String? = nil, whose: CalendarWhose, pay: CalendarTag? = nil, kindDetail: String? = nil, priceCents: Int? = nil, status: CalendarTag? = nil, clash: String? = nil, link: CalendarListLink, invitees: [SessionInvitee]? = nil, series: CalendarListSeries? = nil, pendingMove: CalendarPendingMove? = nil) {
        self.id = id
        self.kind = kind
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.timezone = timezone
        self.zoneNote = zoneNote
        self.date = date
        self.title = title
        self.place = place
        self.who = who
        self.whose = whose
        self.pay = pay
        self.kindDetail = kindDetail
        self.priceCents = priceCents
        self.status = status
        self.clash = clash
        self.link = link
        self.invitees = invitees
        self.series = series
        self.pendingMove = pendingMove
    }

    public var isCancelled: Bool { status?.key == "cancelled" }

    public var waitingTag: String? {
        guard let first = invitees?.first else { return nil }
        if let phone = first.phone, !phone.isEmpty { return "Waiting for \(phone)" }
        guard let name = first.name, !name.isEmpty else { return nil }
        return "Waiting for \(name)"
    }

    public var route: AppLink? {
        if whose.key == "teach" {
            if let id = link.sessionId { return .manageSession(id: id) }
            if let eventId = link.eventId, let dayId = link.dayId { return .eventAttendance(eventId: eventId, dayId: dayId) }
            return nil
        }
        if let id = link.bookingId { return .booking(id: id, token: nil) }
        if let id = link.registrationId { return .registration(id: id, token: nil) }
        return nil
    }
}

public struct CalendarListEmpty: Decodable, Sendable, Equatable {
    public struct Action: Decodable, Sendable, Equatable {
        public let label: String
        public let path: String
    }
    public let text: String
    public let action: Action
}

public struct CalendarListResult: Decodable, Sendable, Equatable {
    public let today: String
    public let chips: [CalendarChip]
    public let items: [CalendarListItem]
    public let empty: CalendarListEmpty?
    public let nextDate: String?
}

extension Call where Input == CalendarListInput, Output == CalendarListResult { public static var getCalendar: Self { .init(.getCalendar) } }

public struct CalendarAgendaScope: Sendable, Equatable {
    public static let all = "all"

    public let today: String
    public let signature: String
    public let chips: [CalendarChip]
    public let items: [CalendarListItem]
    public let empty: CalendarListEmpty?
    private var rawKeys: [String: String] = [:]

    private struct LocalKeys {
        var assigned: [String: String] = [:]
        private var kids = 0

        mutating func local(_ raw: String) -> String {
            if raw == CalendarAgendaScope.all || raw == "teach" || raw == "me" { return raw }
            if let known = assigned[raw] { return known }
            let next = "kid\(kids)"
            kids += 1
            assigned[raw] = next
            return next
        }
    }

    public init(_ list: CalendarListResult, viewer: String) {
        var keys = LocalKeys()
        for raw in list.chips.map(\.key) + list.items.map(\.whose.key) { _ = keys.local(raw) }
        var mapped: [CalendarChip] = []
        var identity: [String] = []
        for chip in list.chips {
            let local = keys.local(chip.key)
            mapped.append(CalendarChip(key: local, label: chip.label, color: chip.color, photoUrl: local.hasPrefix("kid") ? chip.photoUrl : nil))
            identity.append("\(local):\(chip.label):\(CalendarAgenda.fingerprint(chip.key))")
        }
        var shown: [CalendarListItem] = []
        for item in list.items {
            let whose = CalendarWhose(key: keys.local(item.whose.key), label: item.whose.label, color: item.whose.color)
            shown.append(CalendarListItem(id: item.id, kind: item.kind, startsAt: item.startsAt, endsAt: item.endsAt, timezone: item.timezone, zoneNote: item.zoneNote, date: item.date,
                                          title: item.title, place: item.place, who: item.who, whose: whose, pay: item.pay, kindDetail: item.kindDetail, priceCents: item.priceCents, status: item.status, clash: item.clash, link: item.link, series: item.series, pendingMove: item.pendingMove))
        }
        today = list.today
        chips = mapped.count > 1 ? mapped : []
        items = shown
        empty = list.empty
        rawKeys = keys.assigned
        signature = "\(CalendarAgenda.fingerprint(viewer))|\(identity.joined(separator: "|"))"
    }

    public func localKey(for raw: String) -> String? { rawKeys[raw] }

    public func selected(_ picked: String?) -> String {
        guard let picked, picked != Self.all, chips.contains(where: { $0.key == picked }) else { return Self.all }
        return picked
    }

    public func visibleItems(_ selected: String, matching type: CalendarTypeFilter = .all) -> [CalendarListItem] {
        let scoped = selected == Self.all ? items : items.filter { $0.whose.key == selected }
        return scoped.filter { type.matches($0) }
    }
}

/// Build-72 item 5: List type filter (server kinds lesson|group|hitting|camp|tournament|booking;
/// kindDetail private|semi_private|group|hitting on booking rows).
public enum CalendarTypeFilter: String, Sendable, Hashable, Equatable, CaseIterable {
    case all, `private`, group, hitting, camp, tournament

    public var label: String {
        switch self {
        case .all: "All types"
        case .private: "Private lessons"
        case .group: "Group lessons"
        case .hitting: "Paid hitting"
        case .camp: "Camps"
        case .tournament: "Tournaments"
        }
    }

    public var short: String {
        switch self {
        case .all: "All types"
        case .private: "Private"
        case .group: "Group"
        case .hitting: "Hitting"
        case .camp: "Camps"
        case .tournament: "Tournaments"
        }
    }

    public func matches(_ item: CalendarListItem) -> Bool {
        switch self {
        case .all: true
        case .private: item.kindDetail == "private"
        case .group: item.kind == "group"
        case .hitting: item.kind == "hitting" && (item.priceCents ?? 0) > 0
        case .camp: item.kind == "camp"
        case .tournament: item.kind == "tournament"
        }
    }
}

public struct CalendarChipChoice: Sendable, Equatable {
    private var signature: String?
    private var key: String?

    public init() {}

    public mutating func pick(_ key: String, in scope: CalendarAgendaScope) {
        signature = scope.signature
        self.key = key
    }

    public mutating func reset() {
        signature = nil
        key = nil
    }

    public func selected(in scope: CalendarAgendaScope) -> String {
        scope.selected(signature == scope.signature ? key : nil)
    }
}

public struct SeriesGroup: Sendable, Equatable, Identifiable {
    public let series: CalendarListSeries
    public let items: [CalendarListItem]

    public var id: String { series.offeringId.isEmpty ? series.label : series.offeringId }
    public var rep: CalendarListItem { items[0] }
}

public func seriesGroups(_ items: [CalendarListItem]) -> [SeriesGroup] {
    var order: [String] = []
    var byKey: [String: [CalendarListItem]] = [:]
    for item in items {
        guard let s = item.series else { continue }
        let key = s.offeringId.isEmpty ? "label:" + s.label : s.offeringId
        if byKey[key] == nil { order.append(key) }
        byKey[key, default: []].append(item)
    }
    return order.compactMap { key in byKey[key].flatMap { items in items.first?.series.map { SeriesGroup(series: $0, items: items) } } }
}

public struct CalendarAgendaDay: Equatable, Sendable, Identifiable {
    public let date: String
    public let title: String
    public let items: [CalendarListItem]
    public let emptyToday: Bool
    public var id: String { date }
}

public struct CalendarMonthCell: Equatable, Sendable {
    public let date: String
    public let day: Int
    public let isToday: Bool
    public let marks: [Int]
    public let markKinds: [String]
    public let itemCount: Int
    public let pendingMarks: [Bool]

    public init(date: String, day: Int, isToday: Bool, marks: [Int], markKinds: [String], itemCount: Int, pendingMarks: [Bool] = []) {
        self.date = date
        self.day = day
        self.isToday = isToday
        self.marks = marks
        self.markKinds = markKinds
        self.itemCount = itemCount
        self.pendingMarks = pendingMarks
    }
}

public struct CalendarMonthModel: Equatable, Sendable {
    public let title: String
    public let first: String
    public let last: String
    public let weeks: [[CalendarMonthCell?]]
}

public enum CalendarAgenda {
    public static let days = 21
    public static let later = 4
    public static let span = 92
    public static let rangeDays = 366
    public static let maxMarks = 3
    public static let nothingToday = "Nothing today."

    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    private static let longMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    public static func fingerprint(_ text: String) -> String {
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in text.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x100000001b3
        }
        return String(hash, radix: 16)
    }

    public static func weekday(_ date: String) -> Int? {
        guard let p = CivilDate.parse(date) else { return nil }
        let serial = StrictInstant.daysFromCivil(year: p.year, month: p.month, day: p.day)
        return ((serial % 7) + 7 + 4) % 7
    }

    public static func label(_ date: String) -> String {
        guard let p = CivilDate.parse(date), let weekday = weekday(date) else { return date }
        return "\(weekdays[weekday]), \(months[p.month - 1]) \(p.day)"
    }

    public static func title(_ date: String, today: String) -> String {
        if date == today { return "Today · \(label(date))" }
        if let tomorrow = CivilDate.add(today, days: 1), date == tomorrow { return "Tomorrow · \(label(date))" }
        return label(date)
    }

    public static func agenda(_ items: [CalendarListItem], today: String, extraDays: Int = 0, through: String? = nil, earlierDays: Int = 0) -> [CalendarAgendaDay] {
        var result: [CalendarAgendaDay] = []
        let end = through ?? CivilDate.add(today, days: days - 1 + extraDays)
        let from = earlierStart(today: today, earlierDays: earlierDays) ?? today
        guard let end, let start = CivilDate.parse(from), let stop = CivilDate.parse(end) else { return result }
        let horizon = min(max(StrictInstant.daysFromCivil(year: stop.year, month: stop.month, day: stop.day) - StrictInstant.daysFromCivil(year: start.year, month: start.month, day: start.day), 0), rangeDays)
        for offset in 0...horizon {
            guard let date = CivilDate.add(from, days: offset) else { continue }
            let day = items.filter { $0.date == date }
            if day.isEmpty && date != today { continue }
            result.append(CalendarAgendaDay(date: date, title: title(date, today: today), items: day, emptyToday: day.isEmpty))
        }
        for item in items.filter({ $0.date > end && !$0.isCancelled }).prefix(later) {
            if let last = result.last, last.date == item.date {
                result[result.count - 1] = CalendarAgendaDay(date: last.date, title: last.title, items: last.items + [item], emptyToday: false)
            } else {
                result.append(CalendarAgendaDay(date: item.date, title: title(item.date, today: today), items: [item], emptyToday: false))
            }
        }
        return result
    }

    public static func isDashed(_ item: CalendarListItem) -> Bool {
        if item.pendingMove?.hasTimeChange == true { return true }
        return ["invited", "requested", "waitlisted", "offered", "held"].contains(item.status?.key ?? "")
    }

    public static func isSingleInvite(_ item: CalendarListItem) -> Bool {
        item.series == nil && item.status?.key == "invited"
    }

    public static func slot(_ color: Int) -> Int {
        color < 2 ? max(color, 0) : 2 + ((color - 2) % 2)
    }

    public static func clock(_ date: Date, zone: String) -> String {
        VamoFormat.time(date, timeZone: zone).replacingOccurrences(of: ":00 ", with: " ")
    }

    public static func civilDate(_ instant: Date, zone: String) -> String? {
        guard let timeZone = TimeZone(identifier: zone) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let c = calendar.dateComponents([.year, .month, .day], from: instant)
        guard let year = c.year, let month = c.month, let day = c.day else { return nil }
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    public static func today(zone: String, now: Date = Business.now()) -> String? { civilDate(now, zone: zone) }

    public static func agendaInput(today: String, zone: String, extraDays: Int = 0) -> CalendarListInput? {
        guard let end = CivilDate.add(today, days: span - 1 + extraDays) else { return nil }
        return CalendarListInput(from: today, to: end, timezone: zone)
    }

    public static let laterSpan = 21
    public static let earlierSpan = 7

    public static func canShowLater(through: String, today: String) -> Bool {
        guard let cap = CivilDate.add(today, days: rangeDays - 1) else { return true }
        return through < cap
    }

    public static func earlierStart(today: String, earlierDays: Int) -> String? {
        guard earlierDays > 0 else { return today }
        return CivilDate.add(today, days: -earlierDays)
    }

    public static func widenEarlier(_ input: CalendarListInput, today: String, earlierDays: Int) -> CalendarListInput {
        guard let from = earlierStart(today: today, earlierDays: earlierDays), from != today else { return input }
        return CalendarListInput(from: from, to: input.to, timezone: input.timezone)
    }

    public static func canShowEarlier(from: String, today: String) -> Bool {
        guard let floor = CivilDate.add(today, days: -(rangeDays - 1)) else { return true }
        return from > floor
    }

    public static func monthStart(_ date: String) -> String { "\(date.prefix(7))-01" }

    public static func monthEnd(_ date: String) -> String {
        guard let p = CivilDate.parse(monthStart(date)) else { return date }
        return String(format: "%04d-%02d-%02d", p.year, p.month, StrictInstant.daysInMonth(year: p.year, month: p.month))
    }

    public static func previousMonth(_ date: String) -> String { CivilDate.add(monthStart(date), days: -1).map(monthStart) ?? date }

    public static func nextMonth(_ date: String) -> String { CivilDate.add(monthEnd(date), days: 1) ?? date }

    public static func monthInput(date: String, zone: String) -> CalendarListInput {
        CalendarListInput(from: monthStart(date), to: monthEnd(date), timezone: zone)
    }

    public static func inRange(_ date: String, today: String) -> Bool {
        guard let low = CivilDate.add(today, days: -rangeDays), let high = CivilDate.add(today, days: rangeDays) else { return false }
        return date >= low && date <= high
    }

    public static func monthTitle(_ date: String) -> String {
        guard let p = CivilDate.parse(monthStart(date)) else { return date }
        return "\(longMonths[p.month - 1]) \(p.year)"
    }

    public static func month(_ date: String, today: String, items: [CalendarListItem], zone: String) -> CalendarMonthModel {
        let first = monthStart(date)
        let last = monthEnd(date)
        let shown = items.filter { !$0.isCancelled }
        var byDate: [String: [CalendarListItem]] = [:]
        for item in shown {
            guard let day = civilDate(item.startsAt, zone: zone) else { continue }
            byDate[day, default: []].append(item)
        }
        var cells: [CalendarMonthCell?] = Array(repeating: nil, count: weekday(first) ?? 0)
        var cursor = first
        while cursor <= last {
            let day = (byDate[cursor] ?? []).sorted { $0.startsAt < $1.startsAt || ($0.startsAt == $1.startsAt && $0.id < $1.id) }
            cells.append(CalendarMonthCell(date: cursor, day: Int(cursor.suffix(2)) ?? 0, isToday: cursor == today, marks: day.prefix(maxMarks).map { slot($0.whose.color) }, markKinds: day.prefix(maxMarks).map { $0.kind }, itemCount: day.count, pendingMarks: day.prefix(maxMarks).map { $0.pendingMove?.hasTimeChange == true }))
            guard let next = CivilDate.add(cursor, days: 1) else { break }
            cursor = next
        }
        while cells.count % 7 != 0 { cells.append(nil) }
        let weeks = stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0..<$0 + 7]) }
        return CalendarMonthModel(title: monthTitle(date), first: first, last: last, weeks: weeks)
    }

    public static func nextMatchLine(round: String, startsAt: Date?, court: String?, zone: String) -> String {
        "Next match: \(round)" + (startsAt.map { " · \(VamoFormat.dateTime($0, timeZone: zone))" } ?? "") + (court.map { " · \($0)" } ?? "")
    }

    public struct ShownLinks: Equatable, Sendable {
        public let bookings: Set<String>
        public let registrations: Set<String>
    }

    public static func shownLinks(items: [CalendarListItem], today: String) -> ShownLinks {
        let shown = agenda(items, today: today).flatMap(\.items)
        return ShownLinks(bookings: Set(shown.compactMap { $0.whose.key == "teach" ? nil : $0.link.bookingId }), registrations: Set(shown.compactMap { $0.link.registrationId }))
    }

    public static func notes(items: [CalendarListItem], nextMatches: [String: String], invites: [String: [String]]) -> [String: [String]] {
        var result: [String: [String]] = [:]
        var seen = Set<String>()
        for item in items.sorted(by: { $0.startsAt < $1.startsAt || ($0.startsAt == $1.startsAt && $0.id < $1.id) }) {
            if let id = item.link.registrationId, let line = nextMatches[id], seen.insert(id).inserted { result[item.id, default: []].append(line) }
            if item.whose.key != "teach", let id = item.link.bookingId, let lines = invites[id] { result[item.id, default: []].append(contentsOf: lines) }
        }
        return result
    }
}

public enum CalendarViewTab: String, CaseIterable, Sendable {
    case list, day, week, month

    public init(stored: String) { self = CalendarViewTab(rawValue: stored) ?? .day }

    public var label: String {
        switch self {
        case .list: "List"
        case .day: "Day"
        case .week: "Week"
        case .month: "Month"
        }
    }

    public var honorsChips: Bool { self == .list || self == .month }

    public var showsTodo: Bool { self == .day }
}
