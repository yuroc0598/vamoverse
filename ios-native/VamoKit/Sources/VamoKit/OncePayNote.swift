import Foundation

public enum OncePayNote: Sendable {
    public static func pastCutoff(startsAt: Date, windowHours: Int, now: Date = Business.now()) -> Bool {
        now > startsAt.addingTimeInterval(-Double(max(windowHours, 0) * 3600))
    }

    public static func cardChargedNow(timing: String, late: Bool) -> Bool {
        timing == "at_booking" || (timing == "day_before" && late)
    }

    public static func cardChargedNow(timing: String, startsAt: Date, windowHours: Int, now: Date = Business.now()) -> Bool {
        cardChargedNow(timing: timing, late: pastCutoff(startsAt: startsAt, windowHours: windowHours, now: now))
    }

    public static func note(windowHours: Int, startsAt: Date, baseCents: Int, lateFeePct: Int, cardFeeCents: Int,
                            totalCents: Int, timing: String, method: PayMethod, coach: String, timeZone: String, now: Date = Business.now()) -> String? {        guard method == "card" || method == "venmo" || method == "zelle" || method == "cash" else { return nil }
        let late = pastCutoff(startsAt: startsAt, windowHours: windowHours, now: now)
        let fee = WeeklyPayCopy.lateCents(priceCents: baseCents, lateFeePct: lateFeePct)
        let back = baseCents - fee
        if lateFeePct <= 0 {
            return freeNote(windowHours: windowHours, startsAt: startsAt, totalCents: totalCents, timing: timing, method: method,
                            coach: coach, timeZone: timeZone, late: late, fee: fee, back: back, cardFeeCents: cardFeeCents, lateFeePct: lateFeePct)
        }
        if late && !(method == "card" && timing == "after_session") {
            return lateNote(windowHours: windowHours, fee: fee, back: back, cardFeeCents: cardFeeCents, method: method, coach: coach)
        }
        return freeNote(windowHours: windowHours, startsAt: startsAt, totalCents: totalCents, timing: timing, method: method,
                        coach: coach, timeZone: timeZone, late: late, fee: fee, back: back, cardFeeCents: cardFeeCents, lateFeePct: lateFeePct)
    }

    private static func hoursText(_ windowHours: Int) -> String {
        windowHours == 1 ? "1 hour" : "\(windowHours) hours"
    }

    private static func freeLead(windowHours: Int) -> String {
        windowHours <= 0 ? "Free to cancel until it starts." : "Free to cancel until \(hoursText(windowHours)) before."
    }

    private static func share(lateFeePct: Int) -> String {
        if lateFeePct == 100 { return ", the full price" }
        if lateFeePct == 50 { return ", half the price" }
        return ""
    }

    private static func chargeAt(startsAt: Date, windowHours: Int, timeZone: String) -> String {
        let at = startsAt.addingTimeInterval(Double(-windowHours * 3600))
        return "\(VamoFormat.date(at, timeZone: timeZone)) at \(VamoFormat.hourTime(at, timeZone: timeZone))"
    }

    private static func freeNote(windowHours: Int, startsAt: Date, totalCents: Int, timing: String, method: PayMethod,
                                 coach: String, timeZone: String, late: Bool, fee: Int, back: Int, cardFeeCents: Int, lateFeePct: Int) -> String {
        let noFee = fee <= 0
        if method == "card" {
            if timing == "after_session" {
                if noFee {
                    return "Free to cancel until it starts. Nothing is charged now. \(VamoFormat.money(totalCents)) is charged after the lesson."
                }
                if late {
                    return "It’s less than \(hoursText(windowHours)) away, so it can’t be cancelled for free. Nothing is charged now. \(VamoFormat.money(totalCents)) is charged after the lesson."
                }
                return "Nothing is charged now. \(VamoFormat.money(totalCents)) is charged after the lesson."
            }
            if noFee {
                if timing == "day_before" && !cardChargedNow(timing: timing, late: late) {
                    return "Free to cancel until it starts. Your card is charged \(chargeAt(startsAt: startsAt, windowHours: windowHours, timeZone: timeZone))."
                }
                return "Free to cancel until it starts. Your card is charged now."
            }
            let kept = cardFeeCents > 0 ? " The \(VamoFormat.money(cardFeeCents)) card fee isn’t given back." : ""
            if timing == "day_before" && !cardChargedNow(timing: timing, late: late) {
                return "\(freeLead(windowHours: windowHours)) Your card is charged \(chargeAt(startsAt: startsAt, windowHours: windowHours, timeZone: timeZone)), when free cancelling ends. If you cancel later, the late fee is \(VamoFormat.money(fee))\(share(lateFeePct: lateFeePct)).\(kept)"
            }
            return "\(freeLead(windowHours: windowHours)) Your card is charged now. If you cancel later, the late fee is \(VamoFormat.money(fee))\(share(lateFeePct: lateFeePct)).\(kept)"
        }
        if method == "venmo" || method == "zelle" {
            if noFee {
                return "Free to cancel until it starts. Cancel by then and \(coach) pays you back."
            }
            return "\(freeLead(windowHours: windowHours)) Cancel by then and \(coach) pays you back. If you cancel later, the late fee is \(VamoFormat.money(fee))\(share(lateFeePct: lateFeePct))."
        }
        if noFee {
            return "Free to cancel until it starts."
        }
        return "\(freeLead(windowHours: windowHours)) If you cancel later, you still owe \(VamoFormat.money(fee))\(share(lateFeePct: lateFeePct))."
    }

    private static func lateNote(windowHours: Int, fee: Int, back: Int, cardFeeCents: Int, method: PayMethod, coach: String) -> String {
        let lead = "It’s less than \(hoursText(windowHours)) away, so it can’t be cancelled for free."
        if method == "card" {
            let kept = cardFeeCents > 0 ? " The \(VamoFormat.money(cardFeeCents)) card fee isn’t given back." : ""
            let backPart = back > 0 ? "\(VamoFormat.money(back)) back" : "nothing back"
            return "\(lead) Your card is charged now. If you cancel: \(VamoFormat.money(fee)) late fee, \(backPart).\(kept)"
        }
        if method == "venmo" || method == "zelle" {
            let backPart = back > 0 ? "\(coach) sends \(VamoFormat.money(back)) back" : "nothing back"
            return "\(lead) If you cancel: \(VamoFormat.money(fee)) late fee, \(backPart)."
        }
        return "\(lead) If you cancel, you still owe \(VamoFormat.money(fee))."
    }
}

public enum BalancePayNote: Sendable {
    public struct SheetMoney: Sendable, Equatable {
        public let lateFeeCents: Int
        public let paidCents: Int
        public let backCents: Int
        public let feePercent: Int?
        public let prepaidUsed: Bool
    }

    private static func money(_ money: CancelMoney) -> SheetMoney {
        SheetMoney(lateFeeCents: money.lateFeeCents, paidCents: money.paidCents, backCents: money.back.totalCents,
                   feePercent: money.feePercent, prepaidUsed: money.prepaidUsed)
    }

    public static func sheetMoney(quote: CancelQuote?, payFor: PayFor?) -> SheetMoney? {
        guard let quote else { return nil }
        let monies = (payFor?.players(quote) ?? quote.players).map(\.money)
        if monies.count < 2 { return monies.first.map(money) }
        if let together = quote.together, monies.count == quote.players.count { return money(together) }
        return SheetMoney(lateFeeCents: monies.reduce(0) { $0 + $1.lateFeeCents },
                          paidCents: monies.reduce(0) { $0 + $1.paidCents },
                          backCents: monies.reduce(0) { $0 + $1.back.totalCents },
                          feePercent: monies.map { $0.feePercent ?? 0 }.max(),
                          prepaidUsed: monies.contains { $0.prepaidUsed })
    }

    public static func note(status: String, rule: String?, quote: CancelQuote?, payFor: PayFor?, priceCents: Int,
                            cardFeeCents: Int, method: PayMethod, coach: String) -> String? {
        if status == "late_cancelled" { return "This is the late fee for a cancelled booking." }
        let money = sheetMoney(quote: quote, payFor: payFor)
        if money?.prepaidUsed == true { return rule }
        guard let rule else { return nil }
        let fee: Int? = (money?.lateFeeCents ?? 0) > 0 ? money?.lateFeeCents
            : (money?.feePercent ?? nil) == nil || priceCents <= 0 ? nil
            : WeeklyPayCopy.lateCents(priceCents: priceCents, lateFeePct: money?.feePercent ?? 0)
        let back: Int? = (money?.paidCents ?? 0) > 0 ? money?.backCents : fee == nil || priceCents <= 0 ? nil : priceCents - (fee ?? 0)
        let full = fee != nil && priceCents > 0 && fee == priceCents ? ", the full price"
            : fee != nil && priceCents > 0 && (fee ?? 0) * 2 == priceCents ? ", half the price" : ""
        let window = rule.range(of: "until", options: .caseInsensitive) != nil
        let lateIntro = window ? "If you cancel later" : "If you cancel"
        guard let fee else { return rule }
        if fee == 0 {
            if method == "card" { return "\(rule) Your card is charged now." }
            if method != "cash" && window { return "\(rule) Cancel by then and \(coach) pays you back." }
            return rule
        }
        if !window {
            if method == "card" {
                let kept = cardFeeCents > 0 ? " The \(VamoFormat.money(cardFeeCents)) card fee isn’t given back." : ""
                let fate = back == nil || back == 0 ? "nothing back" : "\(VamoFormat.money(back ?? 0)) back"
                return "\(rule) Your card is charged now. If you cancel: \(VamoFormat.money(fee)) late fee, \(fate).\(kept)"
            }
            if method == "cash" { return "\(rule) If you cancel, you still owe \(VamoFormat.money(fee))." }
            let fate = back == nil || back == 0 ? "nothing back" : "\(coach) sends \(VamoFormat.money(back ?? 0)) back"
            return "\(rule) If you cancel: \(VamoFormat.money(fee)) late fee, \(fate)."
        }
        if method == "card" {
            let kept = cardFeeCents > 0 ? " The \(VamoFormat.money(cardFeeCents)) card fee isn’t given back." : ""
            return "\(rule) Your card is charged now. \(lateIntro), the late fee is \(VamoFormat.money(fee))\(full).\(kept)"
        }
        if method == "cash" { return "\(rule) \(lateIntro), you still owe \(VamoFormat.money(fee))\(full)." }
        return "\(rule) Cancel by then and \(coach) pays you back. \(lateIntro), the late fee is \(VamoFormat.money(fee))\(full)."
    }
}
