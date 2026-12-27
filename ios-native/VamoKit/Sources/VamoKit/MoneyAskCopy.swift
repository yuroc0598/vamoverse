import Foundation

public enum GotItCopy {
    public static let yes = "Mark received"
    public static let back = "Back"
    public static let message = "Only confirm money you already have. This moves it to Completed."
    public static let done = "You marked it received."

    public static func question(amount: String, payerFirst: String, item: String, method: PayMethod?, day: String) -> String {
        let way: String
        if method == "cash" {
            way = " in cash"
        } else if let method, method != "card" {
            way = " by \(Labels.shared.payMethod(method))"
        } else {
            way = ""
        }
        let what = item == "Private lesson" ? "a private lesson" : item
        return "Received \(amount) from \(payerFirst)\(way) for \(what), \(day)?"
    }
}

public enum RemindCopy {
    public static let yes = "Send"
    public static let back = "Back"
    public static let message = "They get one reminder for this payment."

    public static func question(amount: String, payerFirst: String, item: String) -> String {
        "Remind \(payerFirst) about \(amount) for \(item)?"
    }

    public static func done(payerFirst: String) -> String {
        "You reminded \(payerFirst)."
    }
}

public enum RefundCopy {
    public static let yes = "Record sent"
    public static let back = "Back"

    public static func question(amount: String, firstName: String) -> String {
        let unsigned = (amount.hasPrefix("−") || amount.hasPrefix("-")) ? String(amount.dropFirst()) : amount
        return "Record \(unsigned) refund to \(firstName)?"
    }

    public static func lessonDate(_ whenText: String) -> String {
        if let range = whenText.range(of: "^[A-Za-z]+, ", options: .regularExpression) {
            return String(whenText[range.upperBound...])
        }
        return whenText
    }

    public static func message(whenText: String, kind: String, methodLabel: String, name: String?, sessionKind: String?) -> String {
        let noun: String
        if sessionKind == "camp" || sessionKind == "lesson" || sessionKind == "session" {
            noun = sessionKind ?? "lesson"
        } else if kind == "registration" {
            noun = "camp"
        } else if let name, !name.isEmpty, name.range(of: "lesson", options: .caseInsensitive) == nil {
            noun = "session"
        } else {
            noun = "lesson"
        }
        return "For the \(lessonDate(whenText)) \(noun) payment, by \(methodLabel). Only record money you already sent."
    }
}

public enum MoneyOrderCopy {
    public static let noDetail = "This order can't be opened yet. Pull to refresh and try again."
}
