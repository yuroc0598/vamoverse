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
        return "Thanks. \(coachFirst) is told you sent \(amount)."
    }
}
