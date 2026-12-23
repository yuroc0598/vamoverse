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

    public init(title: String, subtitle: String?, amountCents: Int, payeeFirst: String, payOptions: [PayOption], suggestedMethod: PayMethod?, payHow: PackPayHow?) {
        self.title = title
        self.subtitle = subtitle
        self.amountCents = amountCents
        self.payeeFirst = payeeFirst
        self.payOptions = payOptions
        self.suggestedMethod = suggestedMethod
        self.payHow = payHow
    }
}

public enum BalancePayQuote {
    public static func ordered(methods: [PayMethod], suggested: PayMethod?) -> [PayMethod] {
        var rest = methods
        if let suggested, let index = rest.firstIndex(of: suggested) {
            rest.remove(at: index)
            return [suggested] + rest
        }
        return rest
    }

    public static func make(title: String, subtitle: String?, amountCents: Int, payeeName: String, payByCard: PayByCard?, how: HowToPay?) -> PaySheetQuote? {
        var methods: [PayMethod] = []
        if payByCard != nil { methods.append("card") }
        if let how {
            if how.venmo != nil { methods.append("venmo") }
            if how.zelle != nil { methods.append("zelle") }
            if how.cash { methods.append("cash") }
        }
        methods = ordered(methods: methods, suggested: how?.method)
        guard !methods.isEmpty else { return nil }
        let options = methods.map { method -> PayOption in
            if method == "card", let card = payByCard {
                return PayOption(method: "card", priceCents: card.amountCents, processingFeeCents: card.processingFeeCents, totalCents: card.totalCents, cardTiming: nil, timingText: nil)
            }
            return PayOption(method: method, priceCents: amountCents, processingFeeCents: 0, totalCents: amountCents, cardTiming: nil, timingText: nil)
        }
        let trimmed = payeeName.trimmingCharacters(in: .whitespacesAndNewlines)
        let first = trimmed.split(separator: " ").first.map(String.init) ?? trimmed
        let payHow = how.map { PackPayHow(venmoHandle: $0.venmo?.handle, venmoQr: $0.venmo?.qr, zelleQr: $0.zelle?.qr, zelleContact: $0.zelle?.contact, takesCash: $0.cash, methodChoices: []) }
        return PaySheetQuote(title: title, subtitle: subtitle, amountCents: amountCents, payeeFirst: first, payOptions: options, suggestedMethod: methods.first, payHow: payHow)
    }
}

public enum PackPayQuote {
    public static func map(packName: String, coachFirst: String, summary: String?, priceCents: Int, quote: PackageQuote) -> PaySheetQuote {
        PaySheetQuote(title: "\(packName) with \(coachFirst)", subtitle: summary, amountCents: priceCents, payeeFirst: coachFirst,
                      payOptions: quote.payOptions, suggestedMethod: quote.suggestedMethod, payHow: quote.payHow)
    }

    public static func mapSignup(title: String, subtitle: String?, payeeFirst: String, quote: EventQuote) -> PaySheetQuote {
        PaySheetQuote(title: title, subtitle: subtitle, amountCents: quote.option.priceCents * max(quote.playerCount, 1), payeeFirst: payeeFirst,
                      payOptions: quote.payOptions, suggestedMethod: quote.suggestedMethod, payHow: quote.payHow)
    }
}
