public enum SentConfirmCopy {
    public static let title = "Report a payment?"
    public static let confirm = "Report payment"
    public static let back = "Back"
    public static let methodConfirmYes = "Yes, I sent it"
    public static let methodCancel = "Cancel"

    public static func message(amount: String, coachName: String) -> String {
        "Confirm that you sent \(amount) outside Vamoverse. \(coachName) still needs to confirm receipt."
    }

    public static func methodConfirmTitle(amount: String, coachFirst: String, method: String) -> String {
        "Did you already send \(amount) to \(coachFirst) by \(method)?"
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
