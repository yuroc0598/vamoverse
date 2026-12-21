import Foundation

public enum MyPageEditCopy {
    public static let title = "Edit your page"
    public static let autosaved = "Changes save automatically."
    public static let seeMyPage = "See my page ›"
    public static let header = "Header"
    public static let photoName = "Photo, name"
    public static let photo = "Photo"
    public static let name = "Name"
    public static let username = "Username"
    public static let about = "About you"
    public static let lessons = "Lessons and prices"
    public static let addLesson = "+ Add a lesson type or pack"
    public static let whereTeach = "Where you teach"
    public static let addCourt = "+ Add a court"
    public static let credentials = "Credentials"
    public static let addCredential = "+ Add a credential"
    public static let upcoming = "Upcoming · open spots"
    public static let sectionOff = "Off: not shown on your page."
    public static let edit = "Edit"
    public static let remove = "Remove"
    public static let removed = "Removed."
    public static let hide = "Hide"
    public static let show = "Show"
    public static let hiddenNote = "Hidden from your page. It stays on the calendar."
    public static let shownNote = "Shown on your page."
    public static let areaTitle = "Area"
    public static let areaField = "Area"
    public static let ratingField = "Rating"
    public static let roleField = "Role"
    public static let roleRatingAreaTitle = "Role · rating · area"
    public static let ratingAreaTitle = "Rating · area"
    public static let save = "Save"
    public static let saved = "Saved."
    public static let privateContact = "Private contact info"
    public static let privateNote = "Only you can see this."
    public static let mobile = "Mobile"
    public static let email = "Email"
    public static let notSet = "Not set"
}

public struct MyPageSession: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let startsAt: Date
    public let endsAt: Date
    public let timezone: String
    public let hidden: Bool
    public let offeringId: String?
    public let kind: String?
    public let capacity: Int
    public let seatsTaken: Int
    public let priceCents: Int

    public init(id: String, title: String, startsAt: Date, endsAt: Date, timezone: String, hidden: Bool, offeringId: String? = nil, kind: String? = nil, capacity: Int = 0, seatsTaken: Int = 0, priceCents: Int = 0) {
        self.id = id
        self.title = title
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.timezone = timezone
        self.hidden = hidden
        self.offeringId = offeringId
        self.kind = kind
        self.capacity = capacity
        self.seatsTaken = seatsTaken
        self.priceCents = priceCents
    }

    private enum Keys: String, CodingKey { case id, title, startsAt, endsAt, timezone, hidden, offeringId, kind, capacity, seatsTaken, priceCents }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        startsAt = try c.decode(Date.self, forKey: .startsAt)
        endsAt = try c.decode(Date.self, forKey: .endsAt)
        timezone = try c.decode(String.self, forKey: .timezone)
        hidden = try c.decodeIfPresent(Bool.self, forKey: .hidden) ?? false
        offeringId = try c.decodeIfPresent(String.self, forKey: .offeringId)
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        capacity = try c.decodeIfPresent(Int.self, forKey: .capacity) ?? 0
        seatsTaken = try c.decodeIfPresent(Int.self, forKey: .seatsTaken) ?? 0
        priceCents = try c.decodeIfPresent(Int.self, forKey: .priceCents) ?? 0
    }

    public var subtitle: String {
        VamoFormat.sessionRange(start: startsAt, end: endsAt, timeZone: timezone)
    }
}

public struct MyPageState: Decodable, Sendable, Equatable {
    public let showCredentials: Bool
    public let showUpcoming: Bool
    public let hiddenSessionIds: [String]
    public let hiddenEventIds: [String]
    public let hiddenOfferingIds: [String]
    public let upcoming: [MyPageSession]

    public var visibleUpcoming: [MyPageSession] { upcoming.filter { !$0.hidden } }

    private enum Keys: String, CodingKey { case showCredentials, showUpcoming, hiddenSessionIds, hiddenEventIds, hiddenOfferingIds, upcoming }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        showCredentials = try c.decode(Bool.self, forKey: .showCredentials)
        showUpcoming = try c.decode(Bool.self, forKey: .showUpcoming)
        hiddenSessionIds = (try? c.decodeIfPresent([String].self, forKey: .hiddenSessionIds)) ?? []
        hiddenEventIds = (try? c.decodeIfPresent([String].self, forKey: .hiddenEventIds)) ?? []
        hiddenOfferingIds = (try? c.decodeIfPresent([String].self, forKey: .hiddenOfferingIds)) ?? []
        upcoming = try c.decode([MyPageSession].self, forKey: .upcoming)
    }
}

public struct MyPageUpdateInput: Encodable, Sendable {
    public var showCredentials: Bool?
    public var showUpcoming: Bool?
    public var hideSessionId: String?
    public var unhideSessionId: String?
    public var hideEventId: String?
    public var unhideEventId: String?
    public var hideOfferingId: String?
    public var unhideOfferingId: String?

    public init(showCredentials: Bool? = nil, showUpcoming: Bool? = nil, hideSessionId: String? = nil, unhideSessionId: String? = nil, hideEventId: String? = nil, unhideEventId: String? = nil, hideOfferingId: String? = nil, unhideOfferingId: String? = nil) {
        self.showCredentials = showCredentials
        self.showUpcoming = showUpcoming
        self.hideSessionId = hideSessionId
        self.unhideSessionId = unhideSessionId
        self.hideEventId = hideEventId
        self.unhideEventId = unhideEventId
        self.hideOfferingId = hideOfferingId
        self.unhideOfferingId = unhideOfferingId
    }

    private enum Keys: String, CodingKey { case showCredentials, showUpcoming, hideSessionId, unhideSessionId, hideEventId, unhideEventId, hideOfferingId, unhideOfferingId }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(showCredentials, forKey: .showCredentials)
        try c.encodeIfPresent(showUpcoming, forKey: .showUpcoming)
        try c.encodeIfPresent(hideSessionId, forKey: .hideSessionId)
        try c.encodeIfPresent(unhideSessionId, forKey: .unhideSessionId)
        try c.encodeIfPresent(hideEventId, forKey: .hideEventId)
        try c.encodeIfPresent(unhideEventId, forKey: .unhideEventId)
        try c.encodeIfPresent(hideOfferingId, forKey: .hideOfferingId)
        try c.encodeIfPresent(unhideOfferingId, forKey: .unhideOfferingId)
    }
}

public enum MyPageEdit {
    public static func appliesCredentials(showCredentials: Bool, count: Int) -> Bool {
        showCredentials && count > 0
    }

    public static func appliesUpcoming(showUpcoming: Bool, sessions: [MyPageSession]) -> [MyPageSession] {
        showUpcoming ? sessions.filter { !$0.hidden } : []
    }

    public static func upcomingExcludesPast(_ sessions: [MyPageSession], now: Date = Date()) -> Bool {
        sessions.allSatisfy { $0.startsAt > now }
    }
}

public struct MyPageUpcomingGroup: Sendable, Equatable {
    public let key: String
    public let sessionIds: [String]
    public let manageId: String
    public let title: String
    public let pattern: String
    public let range: String
    public let spots: String
    public let priceCents: Int

    public init(key: String, sessionIds: [String], manageId: String, title: String, pattern: String, range: String, spots: String, priceCents: Int) {
        self.key = key
        self.sessionIds = sessionIds
        self.manageId = manageId
        self.title = title
        self.pattern = pattern
        self.range = range
        self.spots = spots
        self.priceCents = priceCents
    }
}

public enum MyPageSeries {
    public static func weekdayNames(_ indices: [Int], short: [String], long: [String]) -> String {
        if indices.count == 1 { return long[indices[0]] }
        if indices.count == 2 { return "\(short[indices[0]]) and \(short[indices[1]])" }
        return indices.map { short[$0] }.joined(separator: ", ")
    }

    public static func rangeText(start: Date, end: Date, timeZone: String) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let s = calendar.dateComponents([.hour, .minute], from: start)
        let e = calendar.dateComponents([.hour, .minute], from: end)
        func part(_ h: Int, _ m: Int, suffix: Bool) -> String {
            let h12 = h % 12 == 0 ? 12 : h % 12
            let mm = m == 0 ? "" : ":\(m < 10 ? "0" : "")\(m)"
            let ap = h < 12 ? "AM" : "PM"
            return "\(h12)\(mm)\(suffix ? " \(ap)" : "")"
        }
        let sameMeridiem = (s.hour! < 12) == (e.hour! < 12)
        return "\(part(s.hour!, s.minute!, suffix: !sameMeridiem))–\(part(e.hour!, e.minute!, suffix: true))"
    }

    public static func spotsText(taken: Int, capacity: Int) -> String {
        let left = max(0, capacity - taken)
        if left == 0 { return "Full · join the waitlist" }
        if left == 1 { return "1 spot left" }
        return "\(left) spots left"
    }

    public static func dateRange(_ start: String?, _ end: String?) -> String? {
        guard let start, let a = ymd(start) else { return nil }
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        guard let b = end.flatMap(ymd) else { return "\(months[a.m - 1]) \(a.d)" }
        if a.y == b.y, a.m == b.m { return "\(months[a.m - 1]) \(a.d)–\(b.d)" }
        if a.y == b.y { return "\(months[a.m - 1]) \(a.d)–\(months[b.m - 1]) \(b.d)" }
        return "\(months[a.m - 1]) \(a.d), \(a.y)–\(months[b.m - 1]) \(b.d), \(b.y)"
    }

    private static func ymd(_ s: String) -> (y: Int, m: Int, d: Int)? {
        let p = s.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3, (1...12).contains(p[1]), (1...31).contains(p[2]) else { return nil }
        return (p[0], p[1], p[2])
    }

    public static func groupedSessions(_ items: [MyPageSession]) -> [MyPageUpcomingGroup] {
        var groups: [String: [MyPageSession]] = [:]
        var order: [String] = []
        for item in items {
            guard item.kind != "private", let offering = item.offeringId else { continue }
            if groups[offering] == nil { order.append(offering) }
            groups[offering, default: []].append(item)
        }
        let calendar = Calendar(identifier: .gregorian)
        let short = calendar.shortWeekdaySymbols
        let long = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
        var out: [MyPageUpcomingGroup] = []
        for key in order {
            guard let sessions = groups[key]?.sorted(by: { $0.startsAt < $1.startsAt }), let first = sessions.first else { continue }
            let zone = first.timezone
            var cal = calendar
            cal.timeZone = TimeZone(identifier: zone) ?? .current
            let dayIdx = { (d: Date) in cal.component(.weekday, from: d) - 1 }
            let distinct = Array(Set(sessions.map { dayIdx($0.startsAt) })).sorted()
            let pattern: String
            if distinct.count <= 2, sessions.count <= 2 {
                pattern = sessions.map { "\(short[dayIdx($0.startsAt)]), \(VamoFormat.monthDay($0.startsAt, timeZone: zone))" }.joined(separator: " and ")
            } else {
                pattern = weekdayNames(distinct, short: short, long: long)
            }
            let ranges = Set(sessions.map { rangeText(start: $0.startsAt, end: $0.endsAt, timeZone: zone) })
            out.append(MyPageUpcomingGroup(key: key, sessionIds: sessions.map(\.id), manageId: first.id, title: first.title, pattern: pattern,
                                           range: ranges.count > 1 ? "Times vary" : rangeText(start: first.startsAt, end: first.endsAt, timeZone: zone),
                                           spots: spotsText(taken: first.seatsTaken, capacity: first.capacity), priceCents: first.priceCents))
        }
        return out
    }
}

extension Command where Input == NoInput, Output == MyPageState {
    public static var mypageGet: Self { .init("mypage.get") }
}
extension Command where Input == MyPageUpdateInput, Output == MyPageState {
    public static var mypageUpdate: Self { .init("mypage.update") }
}
