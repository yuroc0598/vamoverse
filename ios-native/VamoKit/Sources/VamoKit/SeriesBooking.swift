import Foundation

public enum SeriesWords {
    public struct Mine: Sendable, Equatable {
        public let playerId: String?
        public let playerName: String
        public let status: String
        public init(playerId: String?, playerName: String, status: String) {
            self.playerId = playerId; self.playerName = playerName; self.status = status
        }
    }

    public static func firstName(_ name: String) -> String { name.split(separator: " ").first.map(String.init) ?? name }

    public static func namesList(_ names: [String]) -> String {
        if names.count <= 1 { return names.joined() }
        return "\(names.dropLast().joined(separator: ", ")) and \(names.last ?? "")"
    }

    private static func kids(_ bookings: [Mine], myPlayerId: String?) -> [String] {
        bookings.filter { $0.playerId != nil && $0.playerId != myPlayerId }.map { firstName($0.playerName) }
    }

    private static func plural(_ joined: String) -> Bool { joined.contains(" and ") || joined.contains(",") }

    public static func dayList(_ days: [String]) -> String {
        if days.count <= 2 { return namesList(days) }
        return "\(days.dropLast().joined(separator: ", ")), and \(days.last ?? "")"
    }

    public static func state(for bookings: [Mine], myPlayerId: String?) -> String? {
        let offered = bookings.filter { $0.status == "offered" }
        if !offered.isEmpty {
            let names = namesList(kids(offered, myPlayerId: myPlayerId))
            return names.isEmpty ? "A spot opened for you" : "A spot opened for \(names)"
        }
        let invited = bookings.filter { $0.status == "invited" }
        if !invited.isEmpty {
            let names = namesList(kids(invited, myPlayerId: myPlayerId))
            return names.isEmpty ? "Invited" : "\(names) \(plural(names) ? "are" : "is") invited"
        }
        let waiting = bookings.filter { $0.status == "waitlisted" }
        if !waiting.isEmpty {
            let names = namesList(kids(waiting, myPlayerId: myPlayerId))
            return names.isEmpty ? "On the waitlist" : "On the waitlist · \(names)"
        }
        let asked = bookings.filter { $0.status == "requested" }
        if !asked.isEmpty {
            let names = namesList(kids(asked, myPlayerId: myPlayerId))
            return names.isEmpty ? "Asked" : "\(names) asked"
        }
        let booked = bookings.filter { $0.status == "confirmed" || $0.status == "held" }
        if !booked.isEmpty {
            let names = namesList(kids(booked, myPlayerId: myPlayerId))
            return names.isEmpty ? "Already booked" : "\(names) \(plural(names) ? "are" : "is") in"
        }
        return nil
    }

    public static func legacy(mine: String?, child: String?) -> String? {
        switch mine {
        case "offered": return "A spot opened for \(child ?? "you")"
        case "booked": return child.map { "\($0) is in" } ?? "You’re booked"
        case "waitlisted": return "On the waitlist"
        case "invited": return "Invited"
        default: return nil
        }
    }
}

public enum SeriesBooking {
    public static func weeklyPayOptions(pickedPage: SessionPage?) -> [PayOption] {
        pickedPage?.session.payOptions ?? []
    }

    public static func weeklySuggestedMethod(pickedPage: SessionPage?) -> PayMethod? {
        guard let page = pickedPage, let s = page.suggestedMethod,
              (page.session.payOptions ?? []).contains(where: { $0.method == s }) else { return nil }
        return s
    }

    public static func weeklyBookDisabled(pending: Bool, pageLoaded: Bool, visitor: Bool, playersEmpty: Bool, needsChoice: Bool, hasIneligible: Bool) -> Bool {
        pending || !pageLoaded || (!visitor && (playersEmpty || needsChoice || hasIneligible))
    }

    public static func days(_ sessions: [SessionView]) -> [[SessionView]] {
        var groups: [[SessionView]] = []
        for session in sessions {
            let day = VamoFormat.dayString(session.startsAt, timeZone: session.timezone)
            if let index = groups.firstIndex(where: { VamoFormat.dayString($0[0].startsAt, timeZone: $0[0].timezone) == day }) {
                groups[index].append(session)
            } else {
                groups.append([session])
            }
        }
        return groups
    }

    public static func chipTitle(_ session: SessionView, dayCount: Int) -> String {
        let day = VamoFormat.date(session.startsAt, timeZone: session.timezone)
        if dayCount < 2 { return day }
        return "\(day) · \(VamoFormat.hourTime(session.startsAt, timeZone: session.timezone))"
    }

    public static func justLine(_ session: SessionView) -> String {
        "Just \(VamoFormat.date(session.startsAt, timeZone: session.timezone)) · \(VamoFormat.hourRange(start: session.startsAt, end: session.endsAt, timeZone: session.timezone))."
    }

    public static func datesLine(_ sessions: [SessionView]) -> String {
        let parts = days(sessions).map { day -> String in
            let head = VamoFormat.monthDay(day[0].startsAt, timeZone: day[0].timezone)
            if day.count < 2 { return head }
            let times = day.map { VamoFormat.hourTime($0.startsAt, timeZone: $0.timezone) }
            return "\(head) at \(SeriesWords.namesList(times))"
        }
        return "You book \(SeriesWords.dayList(parts))."
    }

    public static func weeklyEvery(_ sessions: [SessionView]) -> Bool {
        let firsts = days(sessions).map { $0[0] }
        guard firsts.count > 1 else { return false }
        for pair in zip(firsts, firsts.dropFirst()) {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(identifier: pair.0.timezone) ?? TimeZone(identifier: "America/Los_Angeles")!
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: pair.0.startsAt), to: calendar.startOfDay(for: pair.1.startsAt)).day ?? 0
            if days != 7 { return false }
        }
        return true
    }

    public static func headerLines(series: SeriesHeader, sessions: [SessionView]) -> (kind: String, price: String, coach: String)? {
        guard let first = sessions.first else { return nil }
        var kind = "Group lesson"
        if weeklyEvery(sessions) { kind += " · weekly" }
        if first.capacity > 1 { kind += " · up to \(first.capacity) players" }
        let price = "\(VamoFormat.money(first.priceCents)) per player"
        let coach = "\(series.providerName ?? "") · \(VamoFormat.pluralWeekday(first.startsAt, timeZone: first.timezone)) \(VamoFormat.hourRange(start: first.startsAt, end: first.endsAt, timeZone: first.timezone))"
        return (kind, price, coach)
    }

    public static func levelNumber(system: String?, value: Double) -> String {
        if system == "ntrp" { return String(format: "%.1f", value) }
        if value == value.rounded() { return String(Int(value)) }
        return String(value)
    }

    public static func spotsLine(capacity: Int, taken: Int) -> String {
        let left = capacity - taken
        if left <= 0 { return "Full" }
        if left == 1 { return "1 of \(capacity) spots left" }
        return "\(left) of \(capacity) spots left"
    }

    public static func levelName(system: String?, min: Double?, max: Double?) -> String? {
        let sys = (system ?? "").uppercased()
        if let min, let max {
            return min == max ? "\(sys) \(levelNumber(system: system, value: min))" : "\(sys) \(levelNumber(system: system, value: min))–\(levelNumber(system: system, value: max))"
        }
        if let min { return "\(sys) \(levelNumber(system: system, value: min))+" }
        if let max { return "up to \(sys) \(levelNumber(system: system, value: max))" }
        return nil
    }

    public static func levelLine(_ session: SessionView) -> String {
        let spots = spotsLine(capacity: session.capacity, taken: session.seatsTaken)
        if let level = levelName(system: session.levelSystem, min: session.levelMin, max: session.levelMax) {
            return "Level \(level) · \(spots)."
        }
        return "\(spots)."
    }

    public static func untilDate(_ sessions: [SessionView]) -> String? {
        guard let last = sessions.last else { return nil }
        return VamoFormat.dayString(last.startsAt, timeZone: last.timezone)
    }

    public static func timesLine(unitCents: Int, count: Int, kind: String) -> String {
        "\(VamoFormat.money(unitCents)) per \(kind == "hitting" ? "session" : "lesson") × \(count)"
    }

    public struct WeeklyLine: Sendable, Equatable {
        public let text: String
        public let id: String
        public init(text: String, id: String) { self.text = text; self.id = id }
    }

    public static func joinDateLabels(_ parts: [String]) -> String {
        if parts.count <= 1 { return parts.joined() }
        if parts.count == 2 { return "\(parts[0]) and \(parts[1])" }
        if parts.contains(where: { $0.contains(" and ") }) {
            return "\(parts.dropLast().joined(separator: ", ")), and \(parts.last ?? "")"
        }
        return "\(parts.dropLast().joined(separator: ", ")) and \(parts.last ?? "")"
    }

    public static func dayParts(dates: [OrderQuote.QuoteDate], timeZone: String, timedDays: Set<String> = []) -> [String] {
        var groups: [(key: String, times: [String], order: Date)] = []
        for d in dates.sorted(by: { $0.startsAt < $1.startsAt }) {
            let key = VamoFormat.monthDay(d.startsAt, timeZone: timeZone)
            if let i = groups.firstIndex(where: { $0.key == key }) {
                groups[i].times.append(VamoFormat.hourTime(d.startsAt, timeZone: timeZone))
            } else {
                groups.append((key: key, times: [VamoFormat.hourTime(d.startsAt, timeZone: timeZone)], order: d.startsAt))
            }
        }
        return groups.sorted(by: { $0.order < $1.order }).map { g in
            g.times.count < 2 && !timedDays.contains(g.key) ? g.key : "\(g.key) at \(joinDateLabels(g.times))"
        }
    }

    public static func weeklyLines(quote: OrderQuote, playerIds: [String], spotsLeft: [String: Int], timeZone: String, selfPlayerId: String?) -> [WeeklyLine]? {
        let kids = (quote.players ?? []).filter { kid in playerIds.isEmpty || playerIds.contains(kid.playerId ?? "") }
        guard kids.contains(where: { !($0.dates ?? []).isEmpty }) else { return nil }
        var asked: [(id: String, date: OrderQuote.QuoteDate, answers: [(name: String, waits: Bool)])] = []
        for kid in kids {
            for date in kid.dates ?? [] where date.status == "book" || date.status == "wait" {
                let id = date.sessionId ?? "\(date.startsAt.timeIntervalSince1970)"
                let answer = (name: kid.playerId == selfPlayerId ? "me" : SeriesWords.firstName(kid.name ?? ""), waits: date.status == "wait")
                if let at = asked.firstIndex(where: { $0.id == id }) { asked[at].answers.append(answer) } else { asked.append((id, date, [answer])) }
            }
        }
        asked.sort { $0.date.startsAt < $1.date.startsAt }
        let starts = Dictionary(grouping: Set(kids.flatMap { $0.dates ?? [] }.map(\.startsAt))) { VamoFormat.monthDay($0, timeZone: timeZone) }
        let timedDays = Set(starts.filter { $0.value.count > 1 }.keys)
        let label = { (dates: [OrderQuote.QuoteDate]) in joinDateLabels(dayParts(dates: dates, timeZone: timeZone, timedDays: timedDays)) }
        let who = { (answers: [(name: String, waits: Bool)]) -> String? in
            let names = answers.map(\.name).filter { !$0.isEmpty }
            return answers.count < kids.count && !names.isEmpty ? joinDateLabels(names) : nil
        }
        var lines: [WeeklyLine] = []
        let booked = asked.filter { row in !row.answers.contains { $0.waits } }
        if !booked.isEmpty {
            var groups: [(who: String?, dates: [OrderQuote.QuoteDate])] = [(nil, [])]
            for row in booked {
                let name = who(row.answers)
                if let at = groups.firstIndex(where: { $0.who == name }) { groups[at].dates.append(row.date) } else { groups.append((name, [row.date])) }
            }
            let parts = groups.filter { !$0.dates.isEmpty }.map { group in
                label(group.dates) + (group.who.map { " for \($0)" } ?? "")
            }
            let text = parts.count < 2 ? parts.joined() : "\(parts.dropLast().joined(separator: ", ")), and \(parts.last ?? "")"
            lines.append(WeeklyLine(text: "You book \(text).", id: "series.dates"))
        }
        let waiting = asked.filter { row in row.answers.contains { $0.waits } }
        let mixed = waiting.filter { (spotsLeft[$0.date.sessionId ?? ""] ?? 0) > 0 }
        let full = waiting.filter { (spotsLeft[$0.date.sessionId ?? ""] ?? 0) <= 0 }
        for row in mixed {
            lines.append(WeeklyLine(text: "\(label([row.date])) doesn't have room for \(row.answers.count > 2 ? "everyone" : "both"), so you join the waitlist for that one.", id: "series.waitline"))
        }
        let fullLabels = full.map { row in label([row.date]) + (who(row.answers).map { " for \($0)" } ?? "") }
        if full.contains(where: { who($0.answers) != nil }) || full.count < 2 {
            if fullLabels.count == 1 {
                lines.append(WeeklyLine(text: "\(fullLabels[0]) is full, so you join the waitlist for that one.", id: "series.waitline"))
            } else if fullLabels.count > 1 {
                lines.append(WeeklyLine(text: "\(joinDateLabels(fullLabels)) are full, so you join the waitlist for those.", id: "series.waitline"))
            }
        } else {
            lines.append(WeeklyLine(text: "\(label(full.map(\.date))) are full, so you join the waitlist for those.", id: "series.waitline"))
        }
        for kid in kids {
            let booked = (kid.dates ?? []).filter { $0.status == "booked" }
            if !booked.isEmpty {
                let who = kid.playerId == selfPlayerId ? "You're" : "\(SeriesWords.firstName(kid.name ?? "")) is"
                lines.append(WeeklyLine(text: "\(who) already booked on \(label(booked)).", id: "series.bookedline"))
            }
        }
        return lines.isEmpty ? nil : lines
    }

    public static func onceEach(_ dates: [OrderQuote.QuoteDate]) -> [OrderQuote.QuoteDate] {
        dates.reduce(into: []) { kept, date in if !kept.contains(where: { $0.startsAt == date.startsAt && $0.sessionId == date.sessionId }) { kept.append(date) } }
    }

    public static func doneToast(booked: [OrderQuote.QuoteDate], waitlisted: [OrderQuote.QuoteDate], timeZone: String) -> String? {
        let (booked, waitlisted) = (onceEach(booked), onceEach(waitlisted))
        guard !waitlisted.isEmpty else { return nil }
        let x = joinDateLabels(dayParts(dates: booked, timeZone: timeZone))
        let y = joinDateLabels(dayParts(dates: waitlisted, timeZone: timeZone))
        if booked.isEmpty { return "On the waitlist for \(y), at no charge." }
        return "Booked \(x). On the waitlist for \(y), at no charge."
    }
}
