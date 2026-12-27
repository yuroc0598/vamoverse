import Foundation

public enum VamoFormat {
    public static func zoneShort(_ identifier: String) -> String {
        switch identifier {
        case "America/Los_Angeles": return "Pacific"
        case "America/Denver", "America/Phoenix": return "Mountain"
        case "America/Chicago": return "Central"
        case "America/New_York", "America/Detroit": return "Eastern"
        case "America/Anchorage": return "Alaska"
        case "Pacific/Honolulu": return "Hawaii"
        default: return TimeZone(identifier: identifier)?.abbreviation() ?? "local time"
        }
    }

    public static func money(_ cents: Int) -> String {
        let sign = cents < 0 ? "-" : ""
        let magnitude = cents.magnitude
        let dollars = grouped(magnitude / 100)
        let remainder = magnitude % 100
        return remainder == 0 ? "\(sign)$\(dollars)" : "\(sign)$\(dollars).\(remainder < 10 ? "0" : "")\(remainder)"
    }

    private static func grouped(_ value: UInt) -> String {
        let digits = Array(String(value))
        var out = ""
        for (index, digit) in digits.enumerated() {
            if index > 0, (digits.count - index) % 3 == 0 { out.append(",") }
            out.append(digit)
        }
        return out
    }

    public static let payMethodOrder: [PayMethod] = ["card", "venmo", "zelle", "cash"]

    public static func qrLabel(coach: String, method: PayMethod) -> String {
        Labels.shared.pay("qrLabel", ["coach": coach, "method": Labels.shared.payMethod(method)])
    }

    public static func sentClaim(_ claim: SentClaim, timeZone: String) -> String {
        Labels.shared.pay("sentClaim", ["amount": money(claim.amountCents), "method": Labels.shared.payMethod(claim.method),
                                        "when": dateTimeNoWeekday(claim.at, timeZone: timeZone)])
    }

    public static func sentNote(_ sent: HowToPay.Sent, coach: String) -> String {
        Labels.shared.pay("sentNote", ["coach": coach, "amount": money(sent.amountCents), "method": Labels.shared.payMethod(sent.method)])
            + " " + Labels.shared.pay("sentWaiting", ["coach": coach])
    }

    public static func paidLine(paidCents: Int, refundedCents: Int) -> String? {
        guard paidCents > 0 else { return nil }
        let paid = Labels.shared.pay("paidLine", ["amount": money(paidCents)])
        return refundedCents > 0 ? paid + " · " + Labels.shared.pay("refundedLine", ["amount": money(refundedCents)]) : paid
    }

    public static func upperFirst(_ text: String) -> String { text.prefix(1).uppercased() + text.dropFirst() }

    public static func pastOpen(reported: Bool, cents: Int?) -> String {
        let word = reported ? "Reported paid" : "Not paid"
        guard let cents, cents > 0 else { return word }
        return "\(word) · \(money(cents))"
    }

    public static func notPaid(_ cents: Int) -> String {
        Labels.shared.moneyCopy("notPaidAmount").replacingOccurrences(of: "{amount}", with: money(cents))
    }

    public static func refundDirect(_ refund: RefundDirect) -> String {
        Labels.shared.pay("claimRefundDirect", ["amount": money(refund.amountCents)]) + " by \(Labels.shared.payMethod(refund.method))"
    }

    public static func askBack(_ refund: RefundDirect) -> String {
        Labels.shared.pay("claimAskBack", ["coach": refund.payeeName, "amount": money(refund.amountCents)])
    }

    public static func priceLabel(cents: Int, methods: [PayMethod]) -> String {
        if cents <= 0 || methods.isEmpty { return "Free" }
        return "\(money(cents)) · " + payMethodOrder.filter(methods.contains).map(Labels.shared.payMethod).joined(separator: ", ")
    }

    public static func levelLabel(system: String?, min: Double?, max: Double?) -> String? {
        guard let system, min != nil || max != nil else { return nil }
        let name = system.uppercased()
        if let min, let max { return "\(name) \(number(min))–\(number(max))" }
        if let min { return "\(name) \(number(min))+" }
        return "\(name) up to \(number(max!))"
    }

    public static func ratingLabel(_ r: Rating) -> String {
        "\(Labels.shared.ratingSystem(r.system)) \(number(r.value)) (\(Labels.shared.ratingSource(r.source)))"
    }

    public static func ratingShort(_ r: Rating) -> String {
        "\(Labels.shared.ratingSystem(r.system)) \(number(r.value))"
    }

    public static func levelLimitLabel(system: String?, min: Double?, max: Double?, tiers: [String]?) -> String? {
        let rating = levelLabel(system: system, min: min, max: max)
        let tierText = (tiers ?? []).isEmpty ? nil : tiers!.map { Labels.shared.tier($0) }.joined(separator: ", ")
        if let rating, let tierText { return "\(rating) or \(tierText)" }
        return rating ?? tierText
    }

    public static func levelSummary(ratings: [Rating]?, tier: String?) -> String? {
        if let ratings, !ratings.isEmpty { return ratings.map(ratingLabel).joined(separator: " · ") }
        return tier.map { Labels.shared.tier($0) }
    }

    public static func levelShortSummary(ratings: [Rating]?, tier: String?) -> String? {
        if let ratings, !ratings.isEmpty { return ratings.map(ratingShort).joined(separator: " · ") }
        return tier.map { Labels.shared.tier($0) }
    }

    public static func levelShortFirst(ratings: [Rating]?, tier: String?) -> String? {
        if let first = ratings?.first { return ratingShort(first) }
        return tier.map { Labels.shared.tier($0) }
    }

    public static func number(_ value: Double) -> String {
        value == value.rounded() && abs(value) < 1e15 ? String(Int(value)) : String(value)
    }

    public static func seatsLabel(taken: Int, capacity: Int, waitlist: Int = 0) -> String {
        if capacity == 1 { return taken > 0 ? "Booked" : "Open" }
        let left = Swift.max(0, capacity - taken)
        if left == 0 { return waitlist > 0 ? "Full · \(waitlist) waiting" : "Full · join the waitlist" }
        return "\(left) of \(capacity) spots left"
    }

    public static func coachSeatsLabel(taken: Int, capacity: Int, waitlist: Int = 0, invited: Int = 0) -> String {
        let waiting = waitlist > 0 ? " · \(waitlist) waiting" : ""
        let shown = max(capacity, taken)
        let confirmed = taken - invited
        if invited > 0 && confirmed == 0 { return "\(taken) of \(shown) · not confirmed" + waiting }
        return "\(confirmed) of \(shown) booked" + (invited > 0 ? " · \(invited) not confirmed" : "") + waiting
    }

    public static func policyLabel(windowHours: Int, lateFeePct: Int, noShowPct: Int) -> String {
        let free = windowHours == 0 ? "Free cancellation any time before start" : "Free cancellation up to \(windowHours) hours before"
        let late = lateFeePct != 0 ? "\(lateFeePct)% fee for later cancellations" : "no late-cancel fee"
        let noShow = noShowPct != 0 ? "\(noShowPct)% for no-shows" : "no no-show fee"
        return "\(free); \(late); \(noShow)."
    }

    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    private struct Parts {
        let weekday: Int, month: Int, day: Int, hour: Int, minute: Int
    }

    private static func parts(_ date: Date, _ timeZone: String) -> Parts {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let c = calendar.dateComponents([.weekday, .month, .day, .hour, .minute], from: date)
        return Parts(weekday: c.weekday! - 1, month: c.month! - 1, day: c.day!, hour: c.hour!, minute: c.minute!)
    }

    public static func date(_ date: Date, timeZone: String) -> String {
        let p = parts(date, timeZone)
        return "\(weekdays[p.weekday]), \(months[p.month]) \(p.day)"
    }

    public static func weekday(_ date: Date, timeZone: String) -> String {
        weekdays[parts(date, timeZone).weekday]
    }

    public static func weekdayTime(_ date: Date, timeZone: String) -> String {
        "\(weekdays[parts(date, timeZone).weekday]) \(time(date, timeZone: timeZone))"
    }

    public static func weekdayMonthDayTime(_ date: Date, timeZone: String) -> String {
        let p = parts(date, timeZone)
        return "\(weekdays[p.weekday]) \(months[p.month]) \(p.day), \(time(date, timeZone: timeZone))"
    }

    public static func monthDay(_ date: Date, timeZone: String) -> String {
        let p = parts(date, timeZone)
        return "\(months[p.month]) \(p.day)"
    }

    public static func time(_ date: Date, timeZone: String) -> String {
        let p = parts(date, timeZone)
        let hour12 = p.hour % 12 == 0 ? 12 : p.hour % 12
        return "\(hour12):\(p.minute < 10 ? "0" : "")\(p.minute) \(p.hour < 12 ? "AM" : "PM")"
    }

    public static func hourTime(_ date: Date, timeZone: String) -> String {
        let p = parts(date, timeZone)
        let hour12 = p.hour % 12 == 0 ? 12 : p.hour % 12
        let clock = p.minute == 0 ? "\(hour12)" : "\(hour12):\(p.minute < 10 ? "0" : "")\(p.minute)"
        return "\(clock) \(p.hour < 12 ? "AM" : "PM")"
    }

    public static func hourRange(start: Date, end: Date, timeZone: String) -> String {
        let a = parts(start, timeZone)
        let b = parts(end, timeZone)
        let open12 = a.hour % 12 == 0 ? 12 : a.hour % 12
        let open = a.minute == 0 ? "\(open12)" : "\(open12):\(a.minute < 10 ? "0" : "")\(a.minute)"
        let startPeriod = (a.hour < 12) == (b.hour < 12) ? "" : (a.hour < 12 ? " AM" : " PM")
        return "\(open)\(startPeriod)–\(hourTime(end, timeZone: timeZone))"
    }

    public static func pluralWeekday(_ date: Date, timeZone: String) -> String {
        "\(longWeekdays[parts(date, timeZone).weekday])s"
    }

    public static func dayString(_ date: Date, timeZone: String) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    private static let longWeekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    private static let longMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    public static func dayHeading(_ date: Date, timeZone: String) -> String {
        let p = parts(date, timeZone)
        return "\(longWeekdays[p.weekday]), \(longMonths[p.month]) \(p.day)"
    }

    public static func groupByDay(_ sessions: [SessionView]) -> [(day: String, sessions: [SessionView])] {
        var groups: [(day: String, sessions: [SessionView])] = []
        for session in sessions {
            let day = dayHeading(session.startsAt, timeZone: session.timezone)
            if let index = groups.firstIndex(where: { $0.day == day }) { groups[index].sessions.append(session) }
            else { groups.append((day, [session])) }
        }
        return groups
    }

    public static func dateTime(_ date: Date, timeZone: String) -> String {
        "\(Self.date(date, timeZone: timeZone)), \(time(date, timeZone: timeZone))"
    }

    public static func chatTime(_ date: Date, timeZone: String, now: Date = Date()) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let ago = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        let p = parts(date, timeZone)
        if ago == 0 { return time(date, timeZone: timeZone) }
        if ago < 7 { return "\(weekdays[p.weekday]) \(time(date, timeZone: timeZone))" }
        return "\(months[p.month]) \(p.day)"
    }

    public static func dateTimeNoWeekday(_ date: Date, timeZone: String) -> String {
        let p = parts(date, timeZone)
        return "\(months[p.month]) \(p.day), \(time(date, timeZone: timeZone))"
    }

    public static func sessionRange(start: Date, end: Date, timeZone: String) -> String {
        "\(date(start, timeZone: timeZone)) · \(time(start, timeZone: timeZone)) – \(time(end, timeZone: timeZone))"
    }

    public static func compactRange(start: Date, end: Date, timeZone: String) -> String {
        let p = parts(start, timeZone), q = parts(end, timeZone)
        func t(hour: Int, minute: Int) -> String {
            let h12 = hour % 12 == 0 ? 12 : hour % 12
            let ap = hour < 12 ? "AM" : "PM"
            return minute == 0 ? "\(h12) \(ap)" : "\(h12):\(minute < 10 ? "0" : "")\(minute) \(ap)"
        }
        let a = t(hour: p.hour, minute: p.minute), b = t(hour: q.hour, minute: q.minute)
        return a.suffix(2) == b.suffix(2) ? "\(a.dropLast(3))–\(b)" : "\(a)–\(b)"
    }
}
