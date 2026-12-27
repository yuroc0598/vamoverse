import Foundation

public enum WeeklyPayCopy: Sendable {
    public static func hoursText(_ windowHours: Int) -> String {
        if windowHours == 1 { return "1 hour" }
        return windowHours % 24 == 0 && windowHours >= 48 ? "\(windowHours / 24) days" : "\(windowHours) hours"
    }

    public static func lateCents(priceCents: Int, lateFeePct: Int) -> Int {
        Int((Double(priceCents * lateFeePct) / 100).rounded())
    }

    public static func lateFeeList(dates: [(startsAt: Date, priceCents: Int)], lateFeePct: Int, timeZone: String) -> String? {
        guard Set(dates.map(\.priceCents)).count > 1 else { return nil }
        let items = dates.map { "\(VamoFormat.money(lateCents(priceCents: $0.priceCents, lateFeePct: lateFeePct))) for \(VamoFormat.monthDay($0.startsAt, timeZone: timeZone))" }
        let list = items.count <= 2 ? items.joined(separator: " and ") : "\(items.dropLast().joined(separator: ", ")) and \(items[items.count - 1])"
        let kind = lateFeePct == 100 ? "the full price" : lateFeePct == 50 ? "half its price" : "\(lateFeePct)% of its price"
        return "the late fee is \(kind): \(list)"
    }

    public static func unevenShareLine(lateCents: Int, unitCents: Int) -> String {
        let kind: String
        if unitCents > 0, lateCents * 2 == unitCents { kind = "half its price" }
        else if unitCents > 0, lateCents == unitCents { kind = "its full price" }
        else if unitCents > 0 { kind = "\(lateCents * 100 / unitCents)% of its price" }
        else { kind = "a late fee" }
        return "the late fee is \(kind)"
    }

    private static func lateTail(lateCents: Int, unitCents: Int, players: Int, perDateFees: String?) -> String {
        if let perDateFees { return " If you cancel a lesson later, \(perDateFees)." }
        var share = SeriesAcceptCopy.lateShare(lateCents: lateCents, unitCents: unitCents)
        if players > 1 { share += ", for each player" }
        return " If you cancel a lesson later, the late fee is \(VamoFormat.money(lateCents)), \(share)."
    }

    public static func cardCopy(windowHours: Int, lateCents: Int, unitCents: Int, hasCardFee: Bool, players: Int, firstTooLate: Bool, perDateFees: String? = nil) -> String {
        let kept = hasCardFee ? " Its card fee isn’t given back." : ""
        if windowHours <= 0 || lateCents <= 0 {
            return "Every lesson is free to cancel until it starts. Your card is charged once per lesson, as listed above."
        }
        let hours = hoursText(windowHours)
        let tail = lateTail(lateCents: lateCents, unitCents: unitCents, players: players, perDateFees: perDateFees)
        if firstTooLate {
            return "The first lesson is less than \(hours) away, so it can’t be cancelled for free and is charged now. The others are free to cancel until \(hours) before. That is when your card is charged for them.\(tail)\(kept)"
        }
        return "Each lesson is free to cancel until \(hours) before. That is when your card is charged for it.\(tail)\(kept)"
    }

    public static func venmoCopy(windowHours: Int, lateCents: Int, unitCents: Int, coach: String, players: Int, firstTooLate: Bool, perDateFees: String? = nil) -> String {
        if windowHours <= 0 || lateCents <= 0 {
            return "Every lesson is free to cancel until it starts. Cancel by then and \(coach) pays you back."
        }
        let hours = hoursText(windowHours)
        let tail = lateTail(lateCents: lateCents, unitCents: unitCents, players: players, perDateFees: perDateFees)
        if firstTooLate {
            return "The first lesson is less than \(hours) away, so it can’t be cancelled for free. The others are free to cancel until \(hours) before. Cancel by then and \(coach) pays you back.\(tail)"
        }
        return "Each lesson is free to cancel until \(hours) before. Cancel by then and \(coach) pays you back.\(tail)"
    }

    public struct CopyChoice: Sendable, Equatable {
        public let unitCents: Int
        public let players: Int
        public let perDateFees: String?
    }

    public static func copyChoice(kids: [OrderQuote.Kid], pickedIds: [String], unitPriceCents: Int, lateFeePct: Int, timeZone: String, quotePlayerCount: Int) -> CopyChoice {
        let priced = datePrices(players: kids, pickedIds: pickedIds)
        return CopyChoice(unitCents: unitPriceCents,
                          players: max(pickedIds.isEmpty ? quotePlayerCount : pickedIds.count, 1),
                          perDateFees: lateFeeList(dates: priced, lateFeePct: lateFeePct, timeZone: timeZone))
    }

    public struct PayRow: Sendable, Equatable {
        public let left: String
        public let right: String
    }

    public static func datePrices(players: [OrderQuote.Kid], pickedIds: [String]) -> [(startsAt: Date, priceCents: Int)] {
        var byDate: [String: (startsAt: Date, priceCents: Int)] = [:]
        for player in players where player.playerId != nil && pickedIds.contains(player.playerId ?? "") {
            for date in player.dates ?? [] where date.status == "book" {
                let key = date.sessionId ?? String(date.startsAt.timeIntervalSince1970)
                let row = byDate[key] ?? (date.startsAt, 0)
                byDate[key] = (row.startsAt, row.priceCents + date.priceCents)
            }
        }
        return byDate.values.sorted { $0.startsAt < $1.startsAt }
    }

    private static func namesLine(_ names: [String]) -> String {
        if names.count <= 2 { return names.joined(separator: " and ") }
        return "\(names.dropLast().joined(separator: ", ")) and \(names[names.count - 1])"
    }

    public static func payRows(players: [OrderQuote.Kid], pickedIds: [String], familyFirst: [String: String], card: Bool, windowHours: Int, timeZone: String) -> [PayRow] {
        struct DateRow {
            var startsAt: Date?
            var book: [(priceCents: Int, feeCents: Int, chargeAt: Date?, playerId: String?)] = []
            var wait = false
        }
        var byDate: [String: DateRow] = [:]
        var order: [String] = []
        for player in players where player.playerId != nil && pickedIds.contains(player.playerId ?? "") {
            for date in player.dates ?? [] {
                let key = date.sessionId ?? String(date.startsAt.timeIntervalSince1970)
                if byDate[key] == nil {
                    byDate[key] = DateRow(startsAt: date.startsAt)
                    order.append(key)
                }
                if date.status == "book" {
                    byDate[key]?.book.append((date.priceCents, date.feeCents ?? 0, date.chargeAt, player.playerId))
                } else if date.status == "wait" {
                    byDate[key]?.wait = true
                }
            }
        }
        var dayCount: [String: Int] = [:]
        for key in order {
            guard let at = byDate[key]?.startsAt else { continue }
            let day = VamoFormat.monthDay(at, timeZone: timeZone)
            dayCount[day, default: 0] += 1
        }
        struct Out {
            let left: String
            let right: String
            let at: Date
            let wait: Bool
        }
        var rows: [Out] = []
        for key in order {
            guard let row = byDate[key], let at = row.startsAt else { continue }
            var left = VamoFormat.monthDay(at, timeZone: timeZone)
            if (dayCount[left] ?? 0) > 1 { left += " · \(VamoFormat.hourTime(at, timeZone: timeZone))" }
            if !row.book.isEmpty {
                var label = left
                if row.book.count < pickedIds.count {
                    let names: [String] = row.book.compactMap { entry -> String? in
                        guard let id = entry.playerId else { return nil }
                        if let known = familyFirst[id] { return known }
                        guard let full = players.first(where: { $0.playerId == id })?.name else { return nil }
                        return InviteOptions.firstName(full)
                    }
                    if !names.isEmpty { label += " · \(namesLine(names))" }
                }
                if card && row.book.contains(where: { $0.chargeAt == nil }) {
                    label += ", less than \(hoursText(windowHours)) away"
                }
                if card {
                    let total = row.book.reduce(0) { $0 + $1.priceCents + $1.feeCents }
                    let chargeAt = row.book.compactMap(\.chargeAt).min()
                    let right = chargeAt.map { "\(VamoFormat.money(total)) on \(VamoFormat.date($0, timeZone: timeZone)) at \(VamoFormat.hourTime($0, timeZone: timeZone))" } ?? "\(VamoFormat.money(total)) now"
                    rows.append(Out(left: label, right: right, at: at, wait: false))
                } else {
                    let total = row.book.reduce(0) { $0 + $1.priceCents }
                    rows.append(Out(left: label, right: VamoFormat.money(total), at: at, wait: false))
                }
            }
            if row.wait {
                rows.append(Out(left: "Waitlist", right: "\(VamoFormat.monthDay(at, timeZone: timeZone)) · no charge", at: at, wait: true))
            }
        }
        return rows.sorted { $0.at < $1.at || ($0.at == $1.at && !$0.wait && $1.wait) }.map { PayRow(left: $0.left, right: $0.right) }
    }
}
