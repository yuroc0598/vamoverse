public enum LetGoCopy {
    public static let title = "Let go of this spot?"
    public static let confirm = "Let go"
    public static let keep = "Keep spot"

    public static func message(player: String, camp: String, amount: String?) -> String {
        let tail = amount.map { "Nothing has been charged for the \($0) hold, so you won't pay anything." }
            ?? "Nothing has been charged, so you won't pay anything."
        return "\(player)'s spot in \(camp) goes back to others. \(tail)"
    }
}
