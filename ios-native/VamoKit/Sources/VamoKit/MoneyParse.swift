import Foundation

public enum MoneyParse {
    public static func cents(_ text: String) -> Int? {
        var s = text.replacingOccurrences(of: "$", with: "").filter { !$0.isWhitespace }
        guard !s.isEmpty, s.allSatisfy({ $0.isNumber || $0 == "." || $0 == "," }) else { return nil }
        let loc = Locale.current.decimalSeparator ?? "."
        let dots = s.filter({ $0 == "." }).count
        let commas = s.filter({ $0 == "," }).count
        if dots > 0, commas > 0 {
            let lastDot = s.lastIndex(of: ".")!
            let lastComma = s.lastIndex(of: ",")!
            if lastDot > lastComma {
                guard s[s.index(after: lastDot)...].count <= 2 else { return nil }
                s = s.replacingOccurrences(of: ",", with: "")
            } else {
                guard s[s.index(after: lastComma)...].count <= 2 else { return nil }
                s = s.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
            }
        } else if commas > 0 {
            if loc == "," {
                guard commas == 1 else { return nil }
                s = s.replacingOccurrences(of: ",", with: ".")
            } else if commas == 1, let i = s.lastIndex(of: ","), s[i...].count - 1 <= 2 {
                s = s.replacingOccurrences(of: ",", with: ".")
            } else {
                let groups = s.split(separator: ",", omittingEmptySubsequences: false).map(String.init)
                guard groups.count > 1, (1...3).contains(groups[0].count), groups.dropFirst().allSatisfy({ $0.count == 3 }) else { return nil }
                s = groups.joined()
            }
        } else if dots > 0 {
            if loc != "," {
                guard dots == 1 else { return nil }
            } else if dots == 1, let i = s.lastIndex(of: ".") {
                if s[i...].count - 1 <= 2 {
                    s = s.replacingOccurrences(of: ".", with: ",").replacingOccurrences(of: ",", with: ".")
                } else {
                    let groups = s.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
                    guard groups.count > 1, (1...3).contains(groups[0].count), groups.dropFirst().allSatisfy({ $0.count == 3 }) else { return nil }
                    s = groups.joined()
                }
            } else {
                return nil
            }
        }
        if s.hasPrefix(".") { s = "0" + s }
        if s.hasSuffix(".") { s = String(s.dropLast()) }
        guard !s.isEmpty, s.filter({ $0 == "." }).count <= 1 else { return nil }
        guard let whole = Decimal(string: s, locale: Locale(identifier: "en_US_POSIX")) else { return nil }
        var scaled = whole * 100
        var rounded = Decimal()
        NSDecimalRound(&rounded, &scaled, 0, .plain)
        let value = (rounded as NSDecimalNumber).intValue
        guard value > 0, value < 1_000_000_000 else { return nil }
        return value
    }

    public static func dollars(_ cents: Int) -> String {
        guard cents % 100 != 0 else { return String(cents / 100) }
        return String(format: "%d.%02d", cents / 100, abs(cents % 100))
    }

    public static func savedLine(_ cents: Int) -> String { "Saved as \(VamoFormat.money(cents))" }
}

