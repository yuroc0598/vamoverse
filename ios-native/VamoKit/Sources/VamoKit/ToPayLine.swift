import Foundation

public enum ToPayLine {
    public static func text(fee: String?, failed: String?, note: String?, whenText: String, dueText: String?, howText: String?) -> String {
        let when = whenText.trimmingCharacters(in: .whitespaces)
        let due = dueText?.trimmingCharacters(in: .whitespaces)
        let dueLine: String? = due.flatMap { $0.isEmpty || $0 == when ? nil : $0 }
        let whenLine: String? = when.isEmpty ? nil : when
        return [fee, failed, note, whenLine, dueLine, howText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}
