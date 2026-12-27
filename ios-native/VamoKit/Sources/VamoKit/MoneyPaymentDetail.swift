import Foundation

public struct MoneyPaymentDetail: Equatable, Sendable {
    public struct Fact: Equatable, Sendable {
        public let label: String
        public let value: String
    }

    public static let title = "Payment details"
    public static let missingMethod = "Not selected"
    public static let unrecordedMethod = "Not recorded"
    public static let statusLabel = "Status"
    public static let gone = "This payment is no longer in Money."

    public static func orderPlayers(title: String, what: String?) -> String? {
        guard let what, !what.isEmpty, title.hasPrefix("\(what) · ") else { return nil }
        return String(title.dropFirst(what.count + 3)).split(separator: "·").last.map { $0.trimmingCharacters(in: .whitespaces) }
    }

    public static func cardFee(label: String) -> String? {
        guard let range = label.range(of: "includes "), let fee = label[range.upperBound...].split(separator: " ").first, fee.hasPrefix("$") else { return nil }
        return String(fee)
    }

    static func paidStatus(_ label: String) -> String {
        if label == "Received" || label == "Paid" || label.hasPrefix("Paid by ") { return "Paid" }
        return label
    }

    public static func payBy(dueText: String?) -> String? {
        guard let dueText, !dueText.isEmpty else { return nil }
        return dueText.hasPrefix("Pay by ") ? String(dueText.dropFirst("Pay by ".count)) : dueText
    }

    public static func daysHeader(eventKind: String?) -> String {
        eventKind == "tournament" ? "Dates" : "Days"
    }

    public struct DayRow: Sendable, Equatable {
        public let text: String
        public init(text: String) { self.text = text }
    }

    public static func dayLabel(whenText: String) -> String {
        let head = whenText.split(separator: "·", maxSplits: 1).first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? whenText
        if let comma = head.firstIndex(of: ",") {
            let day = head[head.index(after: comma)...].trimmingCharacters(in: .whitespaces)
            if !day.isEmpty { return day }
        }
        return head.isEmpty ? whenText : head
    }

    public static func joinDays(_ days: [String]) -> String {
        switch days.count {
        case 0: return ""
        case 1: return days[0]
        case 2: return "\(days[0]) and \(days[1])"
        default: return days.dropLast().joined(separator: ", ") + " and " + days.last!
        }
    }

    public static func sessionLabel(whenText: String) -> String {
        let parts = whenText.split(separator: "·", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count == 2 else { return whenText }
        return "\(parts[0]) at \(sessionStart(whenText: whenText))"
    }

    public static func isBilled(_ line: OrderLine) -> Bool {
        line.billed ?? !line.cancelled
    }

    public static func completedDays(_ forText: String?) -> String? {
        guard let text = forText?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { return nil }
        return text.hasPrefix("For ") ? String(text.dropFirst(4)) : text
    }

    public static func liveDayValue(lines: [OrderLine]) -> String? {
        var order: [String] = []
        var times: [String: [String]] = [:]
        for line in lines where isBilled(line) {
            let day = dayLabel(whenText: line.whenText)
            if times[day] == nil { order.append(day); times[day] = [] }
            let start = sessionStart(whenText: line.whenText)
            if let last = times[day]?.last, last == start { continue }
            times[day]?.append(start)
        }
        if order.isEmpty { return nil }
        let parts = order.map { day -> String in
            let starts = times[day] ?? []
            return starts.count > 1 ? "\(day) at \(joinDays(starts))" : day
        }
        return joinDays(parts)
    }

    public static func sessionStart(whenText: String) -> String {
        let parts = whenText.split(separator: "·", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count == 2 else { return whenText }
        let range = parts[1].split(separator: "–", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
        var start = range.first ?? parts[1]
        if !start.localizedCaseInsensitiveContains("m"), range.count == 2, let meridiem = range[1].split(separator: " ").last, meridiem.localizedCaseInsensitiveContains("m") {
            start += " \(meridiem)"
        }
        return start.replacingOccurrences(of: ":00", with: "")
    }

    public static func dayRows(lines: [OrderLine]) -> [DayRow] {
        let live = lines.filter { isBilled($0) }
        if live.isEmpty { return [] }
        var order: [String] = []
        var groups: [String: [OrderLine]] = [:]
        for line in live {
            let key = line.playersText?.trimmingCharacters(in: .whitespaces) ?? ""
            if groups[key] == nil { order.append(key); groups[key] = [] }
            groups[key]?.append(line)
        }
        let sessionSets = order.map { key in Set(groups[key]!.map(\.whenText)) }
        let sameSessions = Set(sessionSets.map { $0.sorted().joined(separator: "\n") }).count == 1
        var dayTimes: [String: Set<String>] = [:]
        for line in live { dayTimes[dayLabel(whenText: line.whenText), default: []].insert(line.whenText) }
        let sessionDay = Set(dayTimes.filter { $0.value.count > 1 }.keys)
        if sameSessions && sessionDay.isEmpty && !live.contains(where: { $0.lateFeeCents > 0 }) {
            var seen = Set<String>()
            let days = live.compactMap { line -> String? in
                let day = dayLabel(whenText: line.whenText)
                if seen.contains(day) { return nil }
                seen.insert(day)
                return day
            }
            if days.isEmpty { return [] }
            let label = days.count == 1 ? "Camp day" : "Camp days"
            return [DayRow(text: "\(label) · \(joinDays(days))")]
        }
        var rows: [DayRow] = []
        for key in order {
            let mine = groups[key]!
            let who = key.isEmpty ? "Camp" : key
            let prefix = order.count > 1 ? "\(who) · " : ""
            let dated = mine.filter { $0.lateFeeCents == 0 && !sessionDay.contains(dayLabel(whenText: $0.whenText)) }
            if !dated.isEmpty {
                let days = dated.map { dayLabel(whenText: $0.whenText) }
                rows.append(DayRow(text: "\(who) · \(joinDays(days)) · \(VamoFormat.money(abs(dated.reduce(0) { $0 + $1.amountCents })))"))
            }
            for line in mine {
                let day = dayLabel(whenText: line.whenText)
                if line.lateFeeCents > 0 {
                    rows.append(DayRow(text: "\(who) · \(day) · late fee · \(VamoFormat.money(abs(line.lateFeeCents)))"))
                } else if sessionDay.contains(day) {
                    rows.append(DayRow(text: "\(prefix)\(sessionLabel(whenText: line.whenText)) · \(VamoFormat.money(abs(line.amountCents)))"))
                }
            }
        }
        return rows
    }

    public let subtitle: String
    public let facts: [Fact]
    public let status: String
    public let viewLabel: String?
    public let viewPath: String?

    public struct Party: Equatable, Sendable {
        public let toName: String
        public let playerName: String
        public let playerId: String?
        public let actorPlayerId: String
        public init(toName: String, playerName: String, playerId: String? = nil, actorPlayerId: String) {
            self.toName = toName; self.playerName = playerName; self.playerId = playerId; self.actorPlayerId = actorPlayerId
        }
    }

    public struct OrderLine: Decodable, Sendable, Equatable {
        public let whenText: String
        public let place: String?
        public let playersText: String?
        public let amountCents: Int
        public let lateFeeCents: Int
        public let cancelled: Bool
        public let backText: String?
        public let billed: Bool?

        public init(whenText: String, place: String? = nil, playersText: String? = nil, amountCents: Int = 0, lateFeeCents: Int = 0, cancelled: Bool = false, backText: String? = nil, billed: Bool? = nil) {
            self.whenText = whenText; self.place = place; self.playersText = playersText
            self.amountCents = amountCents; self.lateFeeCents = lateFeeCents; self.cancelled = cancelled; self.backText = backText
            self.billed = billed
        }

        private enum Keys: String, CodingKey { case whenText, place, playersText, amountCents, lateFeeCents, cancelled, backText, billed }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            whenText = (try? c.decodeIfPresent(String.self, forKey: .whenText)) ?? ""
            place = (try? c.decodeIfPresent(String.self, forKey: .place)) ?? nil
            playersText = (try? c.decodeIfPresent(String.self, forKey: .playersText)) ?? nil
            amountCents = (try? c.decodeIfPresent(Int.self, forKey: .amountCents)) ?? 0
            lateFeeCents = (try? c.decodeIfPresent(Int.self, forKey: .lateFeeCents)) ?? 0
            cancelled = (try? c.decodeIfPresent(Bool.self, forKey: .cancelled)) ?? false
            backText = (try? c.decodeIfPresent(String.self, forKey: .backText)) ?? nil
            billed = (try? c.decodeIfPresent(Bool.self, forKey: .billed)) ?? nil
        }
    }

    public struct OrderTarget: Decodable, Sendable, Equatable {
        public let kind: String
        public let id: String

        public init(kind: String, id: String) { self.kind = kind; self.id = id }

        private enum Keys: String, CodingKey { case kind, id }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? ""
            id = (try? c.decodeIfPresent(String.self, forKey: .id)) ?? ""
        }
    }

    public struct OrderPayment: Decodable, Sendable, Equatable {
        public let title: String
        public let amountCents: Int
        public let dateText: String?
        public let method: String?
        public let status: String
        public let fromName: String?
        public let toName: String?
        public let players: [String]
        public let playersText: String?
        public let cardFeeCents: Int?
        public let lines: [OrderLine]
        public let lateFeeCents: Int
        public let leftToPayCents: Int
        public let eventId: String?
        public let eventKind: String?
        public let messageTarget: OrderTarget?

        private enum Keys: String, CodingKey { case title, amountCents, dateText, method, status, fromName, toName, players, playersText, cardFeeCents, lines, lateFeeCents, leftToPayCents, eventId, eventKind, messageTarget }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
            amountCents = (try? c.decodeIfPresent(Int.self, forKey: .amountCents)) ?? 0
            dateText = (try? c.decodeIfPresent(String.self, forKey: .dateText)) ?? nil
            method = (try? c.decodeIfPresent(String.self, forKey: .method)) ?? nil
            status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? ""
            fromName = (try? c.decodeIfPresent(String.self, forKey: .fromName)) ?? nil
            toName = (try? c.decodeIfPresent(String.self, forKey: .toName)) ?? nil
            players = (try? c.decodeIfPresent([String].self, forKey: .players)) ?? []
            playersText = (try? c.decodeIfPresent(String.self, forKey: .playersText)) ?? nil
            cardFeeCents = (try? c.decodeIfPresent(Int.self, forKey: .cardFeeCents)) ?? nil
            lines = (try? c.decodeIfPresent([OrderLine].self, forKey: .lines)) ?? []
            lateFeeCents = (try? c.decodeIfPresent(Int.self, forKey: .lateFeeCents)) ?? 0
            leftToPayCents = (try? c.decodeIfPresent(Int.self, forKey: .leftToPayCents)) ?? 0
            eventId = (try? c.decodeIfPresent(String.self, forKey: .eventId)) ?? nil
            eventKind = (try? c.decodeIfPresent(String.self, forKey: .eventKind)) ?? nil
            messageTarget = (try? c.decodeIfPresent(OrderTarget.self, forKey: .messageTarget)) ?? nil
        }
    }

    public init(orderRow row: MoneyLedgerRow, methodLabel: (String) -> String, payBy: String?, payment: OrderPayment? = nil, eventKind: String? = nil) {
        let built = Self.orderParts(row: row, methodLabel: methodLabel, payBy: payBy, payment: payment, eventKind: eventKind ?? payment?.eventKind)
        subtitle = built.subtitle
        facts = built.facts
        status = built.status
        viewLabel = built.viewLabel
        viewPath = built.viewPath
    }

    private static func orderParts(row: MoneyLedgerRow, methodLabel: (String) -> String, payBy: String?, payment: OrderPayment? = nil, eventKind: String? = nil) -> (subtitle: String, facts: [Fact], status: String, viewLabel: String?, viewPath: String?) {
        let completed = row.state == "paid" || row.state == "refunded"
        let receive = row.side == "receive"
        let person = row.personFull ?? row.person
        let isRefund = row.state == "refunded" || (row.amountCents != 0 && receive != (row.amountCents > 0))
        var facts = [Fact(label: (isRefund || completed || row.state == "sent") ? "Amount" : "Amount due", value: VamoFormat.money(abs(row.amountCents)))]
        facts.append(Fact(label: (receive != isRefund) ? "From" : "To", value: person))
        if let players = Self.orderPlayers(title: row.title, what: row.what) {
            facts.append(Fact(label: (players.contains(" and ") || players.contains(",")) ? "Players" : "Player", value: players))
        }
        let readMethod = payment?.method.flatMap { $0.isEmpty ? nil : $0 }
        let method = (readMethod ?? row.method.flatMap { $0.isEmpty ? nil : $0 }).map(methodLabel) ?? (completed ? Self.unrecordedMethod : Self.missingMethod)
        facts.append(Fact(label: "Method", value: method))
        let readDate = payment?.dateText.flatMap { $0.isEmpty ? nil : $0 }
        if completed, let paidOn = readDate ?? row.dateText.flatMap({ $0.isEmpty ? nil : $0 }) {
            facts.append(Fact(label: "Paid on", value: paidOn))
        }
        let hasDayRows = payment.map { !dayRows(lines: $0.lines).isEmpty } ?? false
        if !hasDayRows, !row.whenText.isEmpty || (payment?.lines.contains(where: { isBilled($0) }) ?? false) {
            let kind = eventKind ?? payment?.eventKind
            let liveValue = payment.map { liveDayValue(lines: $0.lines) } ?? nil
            let liveCount = payment?.lines.filter({ isBilled($0) }).map({ dayLabel(whenText: $0.whenText) }).reduce(into: Set<String>()) { $0.insert($1) }.count ?? 0
            let value = liveValue ?? row.whenText
            let several = liveCount > 1 || (liveValue == nil && (row.whenText.contains("–") || row.whenText.contains("-")))
            let dayLabel: String
            if kind == "camp" || payment == nil {
                dayLabel = several ? "Camp days" : "Camp day"
            } else if several {
                dayLabel = "Dates"
            } else if kind == "tournament" {
                dayLabel = "Tournament"
            } else {
                dayLabel = "Lesson date"
            }
            facts.append(Fact(label: dayLabel, value: value))
        }
        if let payBy {
            facts.append(Fact(label: "Pay by", value: payBy))
        }
        if completed, !receive, let fee = Self.cardFee(label: row.label) {
            facts.append(Fact(label: "Card fee", value: fee))
        }
        let status: String
        if !completed {
            status = row.label
        } else if row.state == "refunded" {
            status = receive ? "Refunded to \(Broadcasts.firstName(person))" : "Refunded"
        } else {
            status = row.label.hasPrefix("includes ") ? "Paid" : paidStatus(row.label)
        }
        if let destination = row.destination, destination.path.hasPrefix("/"), !destination.path.hasPrefix("//"), !destination.path.contains("\\") {
            return (row.title, facts, status, destination.kind == "event" ? "View camp" : row.sessionKind == "hitting" ? "View session" : "View lesson", destination.path)
        }
        return (row.title, facts, status, nil, nil)
    }

    public init(row: MoneyLedgerRow, methodLabel: (String) -> String, party: Party? = nil) {
        if row.kind == "order" {
            let built = Self.orderParts(row: row, methodLabel: methodLabel, payBy: nil)
            subtitle = built.subtitle
            facts = built.facts
            status = built.status
            viewLabel = built.viewLabel
            viewPath = built.viewPath
            return
        }
        if row.kind == "registration" && !row.title.isEmpty {
            subtitle = row.title
        } else {
            let what = row.what.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            subtitle = what.isEmpty ? row.title : what
        }
        let method = row.method.flatMap { $0.isEmpty ? nil : methodLabel($0) } ?? Self.missingMethod
        let date = row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText
        var facts = [Fact(label: "Amount", value: row.amountText)]
        if let party {
            let receive = row.amountCents >= 0
            let other = row.personFull ?? row.person
            let teaches = row.side == "receive"
            facts.append(Fact(label: receive ? "From" : "To", value: receive || teaches ? other : party.toName))
            let ownBill = teaches ? party.playerName.contains(other) : party.playerId == party.actorPlayerId
            if !ownBill {
                let own = String(party.playerName.split(separator: " ").first ?? Substring(party.playerName))
                let refunded = row.state == "refunded" || (row.amountCents != 0 && (row.side == "receive") != (row.amountCents > 0))
                let rowNames = row.childrenText.flatMap { $0.isEmpty ? nil : $0 }
                let playersValue = refunded ? own : (rowNames ?? own)
                let plural = !refunded && (playersValue.contains(" and ") || playersValue.contains(","))
                facts.append(Fact(label: plural ? "Players" : "Player", value: playersValue))
            }
        }
        facts.append(Fact(label: "Method", value: method))
        facts.append(Fact(label: "Date", value: date))
        let paid = row.state == "paid" || row.state == "refunded"
        if let billed = paid ? Self.completedDays(row.forText) : nil {
            facts.append(Fact(label: "Dates", value: billed))
        } else if row.kind == "registration", !row.whenText.isEmpty {
            facts.append(Fact(label: "Dates", value: row.whenText))
        }
        self.facts = facts
        if row.state == "refunded" {
            status = row.label
        } else if row.state == "paid" {
            status = Self.paidStatus(row.label)
        } else {
            status = row.label
        }
        if let destination = row.destination, destination.path.hasPrefix("/"), !destination.path.hasPrefix("//"), !destination.path.contains("\\") {
            viewLabel = destination.kind == "event" ? "View camp" : row.sessionKind == "hitting" ? "View session" : "View lesson"
            viewPath = destination.path
        } else {
            viewLabel = nil
            viewPath = nil
        }
    }
}

extension Call where Input == OrderIdInput, Output == MoneyPaymentDetail.OrderPayment { public static var getOrderPayment: Self { .init(.getOrderPayment) } }
