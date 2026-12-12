public enum SentConfirmCopy {
    public static let title = "Report a payment?"
    public static let confirm = "Report payment"
    public static let back = "Back"

    public static func message(amount: String, coachName: String) -> String {
        "Confirm that you sent \(amount) outside Vamoverse. \(coachName) still needs to confirm receipt."
    }
}
