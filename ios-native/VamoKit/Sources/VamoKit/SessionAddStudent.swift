public enum SessionAddStudent {
    public static func addedSummary(added: Int, skipped: Int) -> String {
        "Added to \(added) lesson\(added == 1 ? "" : "s").\(skipped > 0 ? " \(skipped) skipped (full or not eligible)." : "")"
    }
}
