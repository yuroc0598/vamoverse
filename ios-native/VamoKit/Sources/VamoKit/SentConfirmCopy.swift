import Foundation

public enum SentConfirmCopy {
    public static let title = "Report a payment?"
    public static let confirm = "Report payment sent"
    public static let back = "Back"
    public static let methodCancel = "Cancel"
    public static let noMoneyMoves = "No money moves here. Only report what you already sent."
    public static let nothingOwed = "Nothing is owed any more. Nothing was reported."

    public static func message(amount: String, coachName: String) -> String {
        noMoneyMoves
    }

    public static func question(amount: String, coachFirst: String, methodLabel: String?, item: String?) -> String {
        var text = "Report \(amount) sent"
        if let methodLabel, !methodLabel.isEmpty {
            text += " by \(methodLabel)"
        }
        text += " to \(coachFirst)"
        if let item = item?.trimmingCharacters(in: .whitespacesAndNewlines), !item.isEmpty {
            text += " for \(item)"
        }
        return text + "?"
    }

    public static func changedAmount(_ newAmount: String) -> String {
        "The amount changed to \(newAmount). Nothing was reported. Review it again."
    }

    public static func paidBy(_ method: String) -> String { "I already paid by \(method)" }

    public static func paidCaution(amount: String, coachFirst: String) -> String {
        "Only tap this after you've already sent \(amount) to \(coachFirst)."
    }

    public static func signupSentTitle(amount: String, coachFirst: String) -> String {
        "Did you send \(amount) to \(coachFirst)?"
    }

    public static let signupYes = "Yes"
    public static let signupNotYet = "Not yet"

    public static func signupSignedTold(player: String, coachFirst: String, amount: String) -> String {
        "\(player) is signed up. We told \(coachFirst) you sent \(amount)."
    }

    public static func signupSigned(player: String) -> String {
        "\(player) is signed up."
    }
}
