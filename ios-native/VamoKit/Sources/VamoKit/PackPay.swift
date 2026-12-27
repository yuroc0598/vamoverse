import Foundation

public enum PackPay {
    public static func confirmLabel(method: PayMethod?, totalCents: Int) -> String {
        if method == "cash" { return "Pay at the court" }
        if method != nil, method != "card" { return "I’ve sent it" }
        return "Pay \(VamoFormat.money(totalCents))"
    }

    public static func doneMessage(method: PayMethod?, coachFirst: String, amountCents: Int, serverMessage: String?) -> String {
        if let serverMessage, !serverMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return serverMessage }
        let amount = VamoFormat.money(amountCents)
        if method == "cash" { return "Done. Pay \(coachFirst) \(amount) at the court." }
        if method == "card" { return "Paid. \(coachFirst) is told." }
        return "Thanks. \(coachFirst) is told you sent \(amount)."
    }

    public enum MarkSentScope: String, Sendable { case booking, registration, order }

    public static func cashAckMessage(method: PayMethod, scope: MarkSentScope, coachFirst: String, amountCents: Int) -> String? {
        guard method == "cash" else { return nil }
        return doneMessage(method: method, coachFirst: coachFirst, amountCents: amountCents, serverMessage: nil)
    }

    /// Item 9: booking-refusal message. Server 403 text wins; fallback mirrors its shape.
    public static func bookingRefusal(_ error: APIError, coach: String? = nil) -> String {
        let server = error.plainMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        if !server.isEmpty { return server }
        if let coach, !coach.isEmpty { return "You can't book \(coach)." }
        return APIError.fallbackMessage
    }
}

public struct PaySheetQuote: Sendable, Equatable {
    public let title: String
    public let subtitle: String?
    public let amountCents: Int
    public let payeeFirst: String
    public let payOptions: [PayOption]
    public let suggestedMethod: PayMethod?
    public let payHow: PackPayHow?
    public let notice: String?
    public let sent: HowToPay.Sent?
    public let dayLines: [String]?
    public let terms: String?

    public init(title: String, subtitle: String?, amountCents: Int, payeeFirst: String, payOptions: [PayOption], suggestedMethod: PayMethod?, payHow: PackPayHow?, notice: String? = nil, sent: HowToPay.Sent? = nil, dayLines: [String]? = nil, terms: String? = nil) {
        self.title = title
        self.subtitle = subtitle
        self.amountCents = amountCents
        self.payeeFirst = payeeFirst
        self.payOptions = payOptions
        self.suggestedMethod = suggestedMethod
        self.payHow = payHow
        self.notice = notice
        self.sent = sent
        self.dayLines = dayLines
        self.terms = terms
    }
}

public enum BalancePayQuote {
    public static func usable(_ quote: PaySheetQuote?, opensCheckout: Bool) -> PaySheetQuote? {
        opensCheckout && quote?.payOptions.isEmpty == true ? nil : quote
    }

    public static func ordered(methods: [PayMethod], suggested: PayMethod?) -> [PayMethod] {
        var rest = methods
        if let suggested, let index = rest.firstIndex(of: suggested) {
            rest.remove(at: index)
            return [suggested] + rest
        }
        return rest
    }

    public static func make(title: String, subtitle: String?, amountCents: Int, payeeName: String, payByCard: PayByCard?, how: HowToPay?, notice: String? = nil, dayLines: [String]? = nil, terms: String? = nil) -> PaySheetQuote? {
        var methods: [PayMethod] = []
        if payByCard != nil { methods.append("card") }
        if let how {
            if how.venmo != nil { methods.append("venmo") }
            if how.zelle != nil { methods.append("zelle") }
            if how.cash { methods.append("cash") }
        }
        methods = ordered(methods: methods, suggested: how?.method)
        let trimmed = payeeName.trimmingCharacters(in: .whitespacesAndNewlines)
        let first = trimmed.split(separator: " ").first.map(String.init) ?? trimmed
        if methods.isEmpty, amountCents == 0 {
            return PaySheetQuote(title: title, subtitle: subtitle, amountCents: 0, payeeFirst: first, payOptions: [], suggestedMethod: nil, payHow: nil, notice: notice, sent: how?.sent, dayLines: dayLines, terms: terms)
        }
        guard !methods.isEmpty else { return nil }
        let options = methods.map { method -> PayOption in
            if method == "card", let card = payByCard {
                return PayOption(method: "card", priceCents: card.amountCents, processingFeeCents: card.processingFeeCents, totalCents: card.totalCents, cardTiming: nil, timingText: nil)
            }
            return PayOption(method: method, priceCents: amountCents, processingFeeCents: 0, totalCents: amountCents, cardTiming: nil, timingText: nil)
        }
        let payHow = how.map { PackPayHow(venmoHandle: $0.venmo?.handle, venmoQr: $0.venmo?.qr, zelleQr: $0.zelle?.qr, zelleContact: $0.zelle?.contact, takesCash: $0.cash, methodChoices: []) }
        return PaySheetQuote(title: title, subtitle: subtitle, amountCents: amountCents, payeeFirst: first, payOptions: options, suggestedMethod: methods.first, payHow: payHow, notice: notice, sent: how?.sent, dayLines: dayLines, terms: terms)
    }
}

public enum PayWords {
    public static func line(_ order: OrderSummary?, payFor: PayFor?, how: HowToPay?, balanceCents: Int, reported: Bool = false) -> String? {
        guard let order else { return nil }
        let cents = balanceCents > 0 ? balanceCents : how?.sent?.amountCents ?? 0
        guard let payFor, cents > 0 else { return "\(order.playersText) · \(order.totalText)" }
        if reported, balanceCents == 0, cents != order.totalCents { return nil }
        return "\(payFor.playersText) · \(VamoFormat.money(cents))"
    }
}

public enum PackPayQuote {
    public static func map(packName: String, coachFirst: String, summary: String?, priceCents: Int, quote: PackageQuote) -> PaySheetQuote {
        PaySheetQuote(title: "\(packName) with \(coachFirst)", subtitle: summary, amountCents: priceCents, payeeFirst: coachFirst,
                      payOptions: quote.payOptions, suggestedMethod: quote.suggestedMethod, payHow: quote.payHow)
    }

    public static func repriced(quote: PaySheetQuote, fresh: PackageQuote, message: String) -> PaySheetQuote {
        PaySheetQuote(title: "\(fresh.package.name) with \(quote.payeeFirst)", subtitle: PackText.publicSummary(fresh.package), amountCents: fresh.package.priceCents, payeeFirst: quote.payeeFirst,
                      payOptions: fresh.payOptions, suggestedMethod: fresh.suggestedMethod, payHow: fresh.payHow, notice: message)
    }

    public static func mapSignup(title: String, subtitle: String?, payeeFirst: String, quote: EventQuote) -> PaySheetQuote {
        PaySheetQuote(title: title, subtitle: subtitle, amountCents: quote.option.priceCents * max(quote.playerCount, 1), payeeFirst: payeeFirst,
                      payOptions: quote.payOptions, suggestedMethod: quote.suggestedMethod, payHow: quote.payHow)
    }
}
