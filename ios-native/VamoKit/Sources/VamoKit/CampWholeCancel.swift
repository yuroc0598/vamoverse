import Foundation

public enum CampWholeCancel {
    public static func countable(_ days: [EventDayView]) -> [EventDayView] {
        days.filter { $0.status != "cancelled" }
    }

    public static func remaining(_ days: [EventDayView], now: Date = Business.now()) -> [EventDayView] {
        countable(days).filter { $0.endsAt > now }.sorted { $0.startsAt < $1.startsAt }
    }

    public static func days(of players: [CancelQuotePlayer], onPage: [EventDayView]) -> [EventDayView] {
        let own = players.flatMap { $0.days ?? [] }
        guard !own.isEmpty else { return onPage }
        var seen = Set<String>()
        return own.filter { seen.insert($0.id).inserted }.sorted { $0.startsAt < $1.startsAt }
    }

    public static func childDays(players: [CancelQuotePlayer], timeZone: String, now: Date = Business.now()) -> [String]? {
        guard Set(players.map { Set(($0.days ?? []).map(\.id)) }).count > 1 else { return nil }
        return players.map { player in
            let dates = remaining(player.days ?? [], now: now).map { VamoFormat.monthDay($0.startsAt, timeZone: timeZone) }
            return "\(MoveCopy.firstName(player.name)): \(SeriesWords.dayList(dates))"
        }
    }

    public static func scopeLine(total: Int, left: Int) -> String {
        if left < total {
            return left == 1 ? "The 1 day that is left" : "The \(left) days that are left"
        }
        if total == 1 { return "1 day" }
        if total == 2 { return "Both days" }
        return "All \(total) days"
    }

    public static func forLabel(days: [EventDayView], timeZone: String) -> String {
        if days.count == 1, let first = days.first {
            return VamoFormat.date(first.startsAt, timeZone: timeZone)
        }
        let dates = days.map { VamoFormat.monthDay($0.startsAt, timeZone: timeZone) }
        if dates.count <= 1 { return dates.joined() }
        return SeriesWords.dayList(dates)
    }

    public static func title(playerCount: Int, firstName: String?) -> String {
        if let firstName, !firstName.isEmpty { return "Cancel \(firstName)’s sign-up?" }
        return "Cancel this sign-up?"
    }

    public static func titleBoth(names: [String]) -> String {
        "Cancel \(MoveCancelCopy.andList(names))’s sign-up?"
    }

    public static func childFeeLines(players: [CancelQuotePlayer], timeZone: String, now: Date = Business.now()) -> [String]? {
        guard players.count > 1, players.allSatisfy({ $0.money.paidCents == 0 }) else { return nil }
        let untils = Set(players.map { $0.money.freeUntil?.timeIntervalSince1970 ?? -1 })
        guard untils.count > 1 else { return nil }
        return players.map { player in
            let name = MoveCopy.firstName(player.name)
            let off = VamoFormat.money((player.money.owedCents ?? 0) - player.money.lateFeeCents)
            let timely = player.money.isFree && (player.money.freeUntil ?? Date.distantFuture) >= now
            if timely, let until = player.money.freeUntil {
                return "\(name): free until \(MoveWhen.dayTime(until, timeZone: timeZone)) · \(off) comes off your bill."
            }
            if timely {
                return "\(name): free until it starts · \(off) comes off your bill."
            }
            if let until = player.money.freeUntil {
                return "\(name): free cancelling ended \(MoveWhen.dayTime(until, timeZone: timeZone)) · \(off) comes off your bill."
            }
            return "\(name): free cancelling ended · \(off) comes off your bill."
        }
    }

    public static func titleTournament(firstName: String, isSelf: Bool, eventTitle: String) -> String {
        isSelf ? "Cancel your spot in \(eventTitle)?" : "Cancel \(firstName)’s spot in \(eventTitle)?"
    }

    public static func doneToast(name: String?, others: [String], coachFirst: String, tournament: Bool = false, leftToPayCents: Int? = nil) -> String {
        let left = (leftToPayCents ?? 0) > 0 ? " \(VamoFormat.money(leftToPayCents!)) is left to pay." : nil
        guard let name else { return "Cancelled.\(left ?? "") \(coachFirst) is told." }
        if others.isEmpty { return "Cancelled.\(left ?? "") \(coachFirst) is told." }
        if tournament { return MoveCancelCopy.spotCancelled(name: name, others: others, coachFirst: coachFirst) }
        if others.count == 1 { return "\(name)’s sign-up cancelled. \(others[0]) is still signed up.\(left ?? "") \(coachFirst) is told." }
        return "\(name)’s sign-up cancelled. \(MoveCancelCopy.andList(others)) are still signed up.\(left ?? "") \(coachFirst) is told."
    }

    public static func startedRule(coachFirst: String) -> String {
        "It has started, so it can’t be cancelled here. Message \(coachFirst) instead."
    }

    public static func keeps(money: CancelMoney, coachFirst: String) -> String? {
        let price = money.owedCents ?? (money.back.totalCents + money.lateFeeCents)
        guard price > 0, money.lateFeeCents > 0 else { return nil }
        let share = Int((Double(money.lateFeeCents) / Double(price) * 100).rounded())
        if share == 50 { return "\(coachFirst) keeps half of the price." }
        if share >= 100 { return "\(coachFirst) keeps the full price." }
        return "\(coachFirst) keeps \(share)% of the price."
    }

    public static func lateRule(money: CancelMoney, coachFirst: String, timeZone: String, withKeeps: Bool) -> String {
        let ended = money.freeUntil.map { "Free cancelling ended \(MoveWhen.dayTime($0, timeZone: timeZone))." } ?? "Free cancelling ended."
        guard withKeeps, let keeps = keeps(money: money, coachFirst: coachFirst) else { return ended }
        return "\(ended) \(keeps)"
    }

    public static func whatLine(eventTitle: String, days: [EventDayView], timeZone: String, tournament: Bool) -> String {
        if tournament {
            if days.count > 1 {
                let dates = days.map { VamoFormat.monthDay($0.startsAt, timeZone: timeZone) }
                return "\(eventTitle) · \(SeriesWords.dayList(dates))"
            }
            if let first = days.first {
                return "\(eventTitle) · \(VamoFormat.date(first.startsAt, timeZone: timeZone)) · \(VamoFormat.hourTime(first.startsAt, timeZone: timeZone))"
            }
            return eventTitle
        }
        let dates = days.map { VamoFormat.monthDay($0.startsAt, timeZone: timeZone) }
        if dates.count <= 1 { return "\(eventTitle) · \(dates.joined())" }
        if consecutive(days, timeZone: timeZone), let first = days.first, let last = days.last {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
            let firstMonth = calendar.dateComponents([.month], from: first.startsAt).month
            let lastMonth = calendar.dateComponents([.month], from: last.startsAt).month
            let lastDay = calendar.dateComponents([.day], from: last.startsAt).day ?? 0
            let tail = firstMonth == lastMonth ? "\(lastDay)" : VamoFormat.monthDay(last.startsAt, timeZone: timeZone)
            return "\(eventTitle) · \(dates.first ?? "")–\(tail)"
        }
        return "\(eventTitle) · \(SeriesWords.dayList(dates))"
    }

    public static func consecutive(_ days: [EventDayView], timeZone: String) -> Bool {
        guard days.count > 1 else { return false }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let starts = days.sorted { $0.startsAt < $1.startsAt }.map { calendar.startOfDay(for: $0.startsAt) }
        for pair in zip(starts, starts.dropFirst()) {
            if calendar.dateComponents([.day], from: pair.0, to: pair.1).day != 1 { return false }
        }
        return true
    }

    public static func isAllDaysLabel(_ label: String) -> Bool {
        let parts = label.lowercased().split(separator: " ").map(String.init)
        guard parts.count == 3, parts[0] == "all", parts[2] == "day" || parts[2] == "days" else { return false }
        return Int(parts[1]) != nil
    }

    public static func regDaysLabel(optionLabel: String, dayIds: [String], days: [EventDayView], timeZone: String) -> String {
        guard isAllDaysLabel(optionLabel) else { return optionLabel }
        let covered = days.filter { dayIds.contains($0.id) }.sorted { $0.startsAt < $1.startsAt }
        let left = covered.filter { $0.status != "cancelled" }
        guard !left.isEmpty, left.count < covered.count else { return optionLabel }
        if left.count == 1, let first = left.first { return VamoFormat.monthDay(first.startsAt, timeZone: timeZone) }
        return SeriesWords.dayList(left.map { VamoFormat.monthDay($0.startsAt, timeZone: timeZone) })
    }

    public static func scope(kind: String, coachFirst: String, timeZone: String, forLabel: String? = nil, takesCards: Bool? = nil) -> MoveCancelScope {
        MoveCancelScope(kind: kind, coachFirst: coachFirst, timeZone: timeZone, sessionTitle: "", count: 1, forLabel: forLabel, takesCards: takesCards)
    }

    private static func nothingToPay(money: CancelMoney, coachFirst: String, timeZone: String) -> MoveCancelQuestion? {
        guard money.lateFeeCents == 0 && money.back.totalCents == 0 && (money.remainingBillCents ?? 0) == 0 else { return nil }
        return MoveCancelQuestion(rule: lateRule(money: money, coachFirst: coachFirst, timeZone: timeZone, withKeeps: false),
                                  sentence: "You haven’t paid, so there’s nothing to pay.", lines: [], button: "Cancel sign-up")
    }

    public static func question(money: CancelMoney, coachFirst: String, timeZone: String, now: Date = Business.now(), tournament: Bool = false, paidFor: String? = nil, forLabel: String? = nil, takesCards: Bool? = nil) -> MoveCancelQuestion {
        let paid = money.paidCents > 0
        let kind = tournament ? "tournament" : "camp"
        let billScope = scope(kind: kind, coachFirst: coachFirst, timeZone: timeZone, forLabel: forLabel, takesCards: takesCards)
        if money.started && !tournament {
            if paid {
                let card = money.back.lines.contains { $0.way == "card" }
                let back: MoveCancelLine = card
                    ? MoveCancelLine(label: "Back to your card", value: VamoFormat.money(money.back.totalCents))
                    : MoveCancelLine(label: "\(coachFirst) sends back", value: VamoFormat.money(money.back.totalCents))
                return MoveCancelQuestion(rule: "The camp has started, so nothing comes back.", sentence: nil,
                                          lines: [MoveCancelLine(label: "Paid", value: VamoFormat.money(money.paidCents)), back],
                                          button: MoveCancelCopy.noRefund)
            }
            if money.lateFeeCents == 0 && money.back.totalCents == 0 && (money.remainingBillCents ?? 0) == 0 {
                return MoveCancelQuestion(rule: "The camp has started.", sentence: "You haven’t paid, so there’s nothing to pay.",
                                          lines: [], button: "Cancel sign-up")
            }
            let late = MoveCancelTable.question(money: money, scope: billScope)
            let button = money.lateFeeCents > 0 ? "Cancel with a \(VamoFormat.money(money.lateFeeCents)) late fee" : late.button
            return MoveCancelQuestion(rule: "The camp has started, so you still owe the full price.", sentence: late.sentence, lines: late.lines, button: button)
        }
        let timely: Bool
        if let until = money.freeUntil {
            timely = money.isFree && until >= now
        } else {
            timely = money.isFree
        }
        if timely {
            let free = MoveCancelTable.question(money: money, scope: scope(kind: kind, coachFirst: coachFirst, timeZone: timeZone))
            let sentence = free.sentence
            return MoveCancelQuestion(rule: free.rule, sentence: sentence, lines: free.lines, button: tournament ? "Cancel spot" : "Cancel sign-up")
        }
        if !paid && !tournament {
            if let nothing = nothingToPay(money: money, coachFirst: coachFirst, timeZone: timeZone) { return nothing }
            return MoveCancelTable.question(money: money, scope: billScope)
        }
        let late = MoveCancelTable.question(money: money, scope: scope(kind: kind, coachFirst: coachFirst, timeZone: timeZone, forLabel: tournament ? nil : forLabel))
        var lines = late.lines
        if tournament, let paidFor, let first = lines.first, first.label == "Paid" {
            lines[0] = MoveCancelLine(label: "Paid for \(paidFor)", value: first.value)
        }
        return MoveCancelQuestion(rule: lateRule(money: money, coachFirst: coachFirst, timeZone: timeZone, withKeeps: true),
                                  sentence: late.sentence, lines: lines, button: late.button)
    }
}

public struct CampSignupTermsChild: Sendable, Equatable {
    public let name: String
    public let priceCents: Int
    public let firstStart: Date
    public init(name: String, priceCents: Int, firstStart: Date) { self.name = name; self.priceCents = priceCents; self.firstStart = firstStart }
}

public struct CampSignupTermsData: Sendable, Equatable {
    public let fullRefundDaysBefore: Int
    public let lateRefundPct: Int
    public let timeZone: String
    public let coachFirst: String
    public let children: [CampSignupTermsChild]
    public let noun: String
    public init(fullRefundDaysBefore: Int, lateRefundPct: Int, timeZone: String, coachFirst: String, children: [CampSignupTermsChild], noun: String = "camp") {
        self.fullRefundDaysBefore = fullRefundDaysBefore; self.lateRefundPct = lateRefundPct
        self.timeZone = timeZone; self.coachFirst = coachFirst; self.children = children
        self.noun = noun
    }
}

public enum CampSignupTerms {
    public static func box(terms: CampSignupTermsData, method: String, now: Date = Business.now()) -> [String]? {
        guard !terms.children.isEmpty else { return nil }
        let same = Set(terms.children.map { "\($0.priceCents)-\($0.firstStart.timeIntervalSince1970)" }).count == 1
        if same, let child = terms.children.first {
            return [sentence(terms: terms, priceCents: terms.children.reduce(0) { $0 + $1.priceCents }, firstStart: child.firstStart, method: method, now: now)]
        }
        return terms.children.map { "\(MoveCopy.firstName($0.name)): \(sentence(terms: terms, priceCents: $0.priceCents, firstStart: $0.firstStart, method: method, now: now))" }
    }

    public static func billBox(terms: CampSignupTermsData, method: String, freeUntil: Date?, now: Date = Business.now()) -> [String]? {
        guard let freeUntil, !terms.children.isEmpty, terms.children.allSatisfy({ $0.firstStart > now }) else { return nil }
        let same = Set(terms.children.map { "\($0.priceCents)-\($0.firstStart.timeIntervalSince1970)" }).count == 1
        if same, let child = terms.children.first {
            return [billSentence(terms: terms, priceCents: terms.children.reduce(0) { $0 + $1.priceCents }, firstStart: child.firstStart, method: method, freeUntil: freeUntil, now: now)]
        }
        return terms.children.map { "\(MoveCopy.firstName($0.name)): \(billSentence(terms: terms, priceCents: $0.priceCents, firstStart: $0.firstStart, method: method, freeUntil: freeUntil, now: now))" }
    }

    private static func billSentence(terms: CampSignupTermsData, priceCents: Int, firstStart: Date, method: String, freeUntil: Date, now: Date) -> String {
        let feePct = max(0, 100 - terms.lateRefundPct)
        let start = MoveWhen.dayTime(firstStart, timeZone: terms.timeZone)
        if feePct == 0 {
            let line = "Free to cancel until \(start), when the \(terms.noun) starts."
            return method == "card" ? "Your card is charged now. " + line : line
        }
        let untilText = MoveWhen.dayTime(freeUntil, timeZone: terms.timeZone)
        let late = freeUntil < now && firstStart > now
        let fee = priceCents * feePct / 100
        let back = priceCents - fee
        let half = feePct == 50
        var out = ""
        if method == "card" { out += "Your card is charged now. " }
        if late {
            out += "Free cancelling ended \(untilText). If you cancel before \(start), when the \(terms.noun) starts, "
            out += middleAfter(terms: terms, feePct: feePct, half: half, fee: fee, back: back, priceCents: priceCents, method: method)
        } else {
            out += "Free to cancel until \(untilText). "
            out += middle(terms: terms, feePct: feePct, half: half, fee: fee, back: back, priceCents: priceCents, method: method)
        }
        out += billTail(terms: terms, feePct: feePct, method: method, start: start)
        return out
    }

    private static func billTail(terms: CampSignupTermsData, feePct: Int, method: String, start: String) -> String {
        switch method {
        case "cash":
            return "From \(start), when the \(terms.noun) starts, you owe all of it."
        default:
            return "From \(start), when the \(terms.noun) starts, nothing comes back."
        }
    }

    public static func billPriceExcludingFees(parts: [RegistrationBillPart]?, fallbackCents: Int) -> Int {
        guard let parts, !parts.isEmpty else { return fallbackCents }
        let sum = parts.filter { $0.lateFeeCents <= 0 }.reduce(0) { $0 + $1.amountCents }
        return sum > 0 ? sum : fallbackCents
    }

    public struct BillKid: Sendable, Equatable {
        public let kid: String
        public let freeText: String
        public let ended: Bool
        public let startText: String
        public let startMs: Double
        public let campStartMs: Double
        public let priceCents: Int
        public let feePercent: Int?
    }

    public static func start(of player: CancelQuotePlayer) -> Date? {
        let on = (player.days ?? []).filter { $0.status == "scheduled" }.map(\.startsAt)
        let money = player.money
        guard let until = money.freeUntil, let hours = money.windowHours, (money.feePercent ?? 0) > 0, money.freeBecause != "coach_moved" else { return on.min() }
        return (on + [until.addingTimeInterval(Double(hours) * 3600)]).min()
    }

    public static func billStart(players: [CancelQuotePlayer]) -> Date? { players.compactMap(start(of:)).min() }

    public static func billKidLines(players: [CancelQuotePlayer], parts: [RegistrationBillPart], refundFullDaysBefore: Int,
                                    paidCents: Int, timeZone: String, coachFirst: String, method: String, noun: String = "camp", now: Date = Business.now()) -> [String]? {
        guard paidCents <= 0 else { return nil }
        var byChild: [String: (amount: Int, feeOnly: Bool)] = [:]
        for p in parts {
            var cur = byChild[p.child] ?? (amount: 0, feeOnly: true)
            if p.lateFeeCents <= 0 {
                cur.amount += p.amountCents
                cur.feeOnly = false
            }
            byChild[p.child] = cur
        }
        let at = now.timeIntervalSince1970
        var kids: [BillKid] = []
        for p in players {
            guard let freeUntil = p.money.freeUntil else { continue }
            guard let agg = byChild[p.name], !agg.feeOnly else { continue }
            let freeMs = freeUntil.timeIntervalSince1970
            let start = start(of: p) ?? freeUntil.addingTimeInterval(Double(refundFullDaysBefore * 86400))
            let startMs = start.timeIntervalSince1970
            kids.append(BillKid(kid: MoveCopy.firstName(p.name),
                                freeText: MoveWhen.dayTime(freeUntil, timeZone: timeZone),
                                ended: freeMs < at && startMs > at,
                                startText: MoveWhen.dayTime(start, timeZone: timeZone),
                                startMs: startMs, campStartMs: 0,
                                priceCents: agg.amount, feePercent: p.money.feePercent))
        }
        guard kids.count >= 2 else { return nil }
        let campStartMs = kids.map(\.startMs).min() ?? 0
        guard !kids.allSatisfy({ $0.startMs == campStartMs }) else { return nil }
        kids = kids.sorted { $0.startMs < $1.startMs }.map {
            BillKid(kid: $0.kid, freeText: $0.freeText, ended: $0.ended, startText: $0.startText,
                    startMs: $0.startMs, campStartMs: campStartMs, priceCents: $0.priceCents, feePercent: $0.feePercent)
        }
        let lines = kids.map { kidLine($0, coachFirst: coachFirst, method: method, noun: noun) }
        return method == "card" ? ["Your card is charged now."] + lines : lines
    }

    private static func kidLine(_ k: BillKid, coachFirst: String, method: String, noun: String) -> String {
        let pct = k.feePercent ?? 50
        let fee = k.priceCents * pct / 100
        let back = k.priceCents - fee
        let share = pct == 50 ? "half the price" : "\(100 - pct)% of the price"
        let whereText = k.startMs == k.campStartMs ? "the \(noun) starts" : "\(k.kid)’s first day starts"
        if k.ended {
            let head = "\(k.kid): free cancelling ended \(k.freeText). If you cancel before \(k.startText), when \(whereText), "
            if pct >= 100 && method != "cash" { return "\(head)nothing comes back." }
            if method == "cash" { return "\(head)you still owe \(VamoFormat.money(fee)). From then on, you owe all of it." }
            if method == "card" {
                return "\(head)\(share) comes back: \(VamoFormat.money(back)), without the card fee. From then on, nothing comes back."
            }
            return "\(head)\(coachFirst) sends \(share) back: \(VamoFormat.money(back)). From then on, nothing comes back."
        }
        let head = "\(k.kid): free to cancel until \(k.freeText)."
        let tail = " From \(k.startText), when \(whereText), nothing comes back."
        if k.feePercent != nil && k.feePercent != 50 {
            if k.feePercent == 0 { return head }
            if k.feePercent == 100 {
                if method == "cash" { return "\(head) If you cancel later, you still owe \(VamoFormat.money(fee)), the full price." }
                return "\(head) If you cancel later, nothing comes back."
            }
            return "\(head) If you cancel later, the late fee is \(VamoFormat.money(fee))."
        }
        if method == "card" { return "\(head) After that, \(share) comes back: \(VamoFormat.money(back)), without the card fee.\(tail)" }
        if method == "cash" { return "\(head) After that, you still owe \(VamoFormat.money(fee)). From \(k.startText), when \(whereText), you owe all of it." }
        return "\(head) After that, \(coachFirst) sends \(share) back: \(VamoFormat.money(back)).\(tail)"
    }

    private static func sentence(terms: CampSignupTermsData, priceCents: Int, firstStart: Date, method: String, now: Date) -> String {
        let feePct = max(0, 100 - terms.lateRefundPct)
        let start = MoveWhen.dayTime(firstStart, timeZone: terms.timeZone)
        if feePct == 0 {
            let line = "Free to cancel until \(start), when the \(terms.noun) starts."
            return method == "card" ? "Your card is charged now. " + line : line
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: terms.timeZone) ?? TimeZone(identifier: "America/Los_Angeles")!
        let until = calendar.date(byAdding: .day, value: -terms.fullRefundDaysBefore, to: firstStart) ?? firstStart
        let untilText = MoveWhen.dayTime(until, timeZone: terms.timeZone)
        let late = until < now && firstStart > now
        let fee = priceCents * feePct / 100
        let back = priceCents - fee
        let half = feePct == 50
        var out = ""
        if method == "card" { out += "Your card is charged now. " }
        if late {
            out += "Free cancelling ended \(untilText). If you cancel before \(start), when the \(terms.noun) starts, "
            out += middleAfter(terms: terms, feePct: feePct, half: half, fee: fee, back: back, priceCents: priceCents, method: method)
        } else {
            out += "Free to cancel until \(untilText). "
            out += middle(terms: terms, feePct: feePct, half: half, fee: fee, back: back, priceCents: priceCents, method: method)
        }
        out += tail(terms: terms, feePct: feePct, half: half, fee: fee, priceCents: priceCents, method: method, start: start)
        return out
    }

    private static func middle(terms: CampSignupTermsData, feePct: Int, half: Bool, fee: Int, back: Int, priceCents: Int, method: String) -> String {
        switch method {
        case "card":
            if half { return "After that, half the price comes back: \(VamoFormat.money(back)), without the card fee. " }
            if feePct == 100 { return "After that, nothing comes back. " }
            return "After that, \(100 - feePct)% of the price comes back: \(VamoFormat.money(back)), without the card fee. "
        case "cash":
            return "After that, you still owe \(VamoFormat.money(feePct == 100 ? priceCents : fee)). "
        default:
            if half { return "After that, \(terms.coachFirst) sends half the price back: \(VamoFormat.money(back)). " }
            if feePct == 100 { return "After that, nothing comes back. " }
            return "After that, \(terms.coachFirst) sends \(100 - feePct)% of the price back: \(VamoFormat.money(back)). "
        }
    }

    private static func middleAfter(terms: CampSignupTermsData, feePct: Int, half: Bool, fee: Int, back: Int, priceCents: Int, method: String) -> String {
        middle(terms: terms, feePct: feePct, half: half, fee: fee, back: back, priceCents: priceCents, method: method)
            .replacingOccurrences(of: "After that, ", with: "")
    }

    private static func tail(terms: CampSignupTermsData, feePct: Int, half: Bool, fee: Int, priceCents: Int, method: String, start: String) -> String {
        switch method {
        case "card":
            return "From \(start), when the \(terms.noun) starts, nothing comes back."
        case "cash":
            return "From \(start), when the \(terms.noun) starts, you owe all of it."
        default:
            var tail = "From \(start), when the \(terms.noun) starts, nothing comes back."
            if feePct == 100 {
                tail += " If you cancel late and haven’t paid, you owe the full \(VamoFormat.money(priceCents))."
            } else {
                tail += " If you cancel late and haven’t paid, you owe the late fee: \(VamoFormat.money(fee)), and \(VamoFormat.money(priceCents)) once the \(terms.noun) has started."
            }
            return tail
        }
    }
}
