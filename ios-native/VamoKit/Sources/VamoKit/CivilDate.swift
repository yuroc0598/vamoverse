import Foundation

public enum CivilDate {
    public static func parse(_ text: String) -> (year: Int, month: Int, day: Int)? {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        guard text.utf8.count == 10, parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              text.utf8.allSatisfy({ ($0 >= 48 && $0 <= 57) || $0 == 45 }),
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]), year >= 1,
              (1...12).contains(month), (1...StrictInstant.daysInMonth(year: year, month: month)).contains(day) else { return nil }
        return (year, month, day)
    }

    public static func add(_ text: String, days: Int) -> String? {
        guard let parts = parse(text) else { return nil }
        let serial = StrictInstant.daysFromCivil(year: parts.year, month: parts.month, day: parts.day) + days
        let z = serial + 719_468
        let era = (z >= 0 ? z : z - 146_096) / 146_097
        let doe = z - era * 146_097
        let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365
        let y = yoe + era * 400
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let day = doy - (153 * mp + 2) / 5 + 1
        let month = mp < 10 ? mp + 3 : mp - 9
        let year = month <= 2 ? y + 1 : y
        guard year >= 1, year <= 9999 else { return nil }
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    public static func week(from start: String) -> [String]? {
        guard parse(start) != nil else { return nil }
        let dates = (0..<7).compactMap { add(start, days: $0) }
        return dates.count == 7 ? dates : nil
    }
}
