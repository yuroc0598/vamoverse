public enum SessionAddStudent {
    public static func addedSummary(added: Int, skipped: Int) -> String {
        "Added to \(added) lesson\(added == 1 ? "" : "s").\(skipped > 0 ? " \(skipped) skipped (full or not eligible)." : "")"
    }

    public static func addedDetail(name: String, added: Int, results: [PlayersAdded.Result]) -> String {
        let head = added > 1 ? "Added \(name) to \(added) lessons." : added == 1 ? "Added \(name)." : nil
        let first = name.split(separator: " ").first.map(String.init) ?? name
        let confirm = added > 0 && results.contains { $0.status == "invited" } ? "\(first) needs to confirm." : nil
        let skipped = results.compactMap(\.message)
        return ([head, confirm].compactMap { $0 } + skipped).joined(separator: " ")
    }
}
