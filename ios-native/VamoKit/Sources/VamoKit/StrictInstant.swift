import Foundation

public struct StrictInstant: Sendable, Equatable {
    public let date: Date
    public let offsetSeconds: Int

    public static func parse(_ text: String) -> StrictInstant? {
        let scalars = Array(text.utf8)
        var index = 0

        func digits(_ count: Int) -> Int? {
            guard index + count <= scalars.count else { return nil }
            var value = 0
            for k in 0..<count {
                let c = scalars[index + k]
                guard c >= 48, c <= 57 else { return nil }
                value = value * 10 + Int(c - 48)
            }
            index += count
            return value
        }
        func expect(_ byte: UInt8) -> Bool {
            guard index < scalars.count, scalars[index] == byte else { return false }
            index += 1
            return true
        }

        guard let year = digits(4), expect(45), let month = digits(2), expect(45), let day = digits(2), expect(84),
              let hour = digits(2), expect(58), let minute = digits(2), expect(58), let second = digits(2) else { return nil }
        guard (1...12).contains(month), (0...23).contains(hour), (0...59).contains(minute), (0...59).contains(second), year >= 1 else { return nil }
        guard (1...daysInMonth(year: year, month: month)).contains(day) else { return nil }

        var nanos = 0
        if index < scalars.count, scalars[index] == 46 {
            index += 1
            let start = index
            var value = 0
            while index < scalars.count, scalars[index] >= 48, scalars[index] <= 57 {
                if index - start < 9 { value = value * 10 + Int(scalars[index] - 48) }
                index += 1
            }
            let count = index - start
            guard count >= 1, count <= 9 else { return nil }
            nanos = value
            for _ in 0..<(9 - count) { nanos *= 10 }
        }

        var offset = 0
        if expect(90) {
            offset = 0
        } else if index < scalars.count, scalars[index] == 43 || scalars[index] == 45 {
            let sign = scalars[index] == 43 ? 1 : -1
            index += 1
            guard let offsetHours = digits(2), expect(58), let offsetMinutes = digits(2),
                  (0...23).contains(offsetHours), (0...59).contains(offsetMinutes) else { return nil }
            offset = sign * (offsetHours * 3600 + offsetMinutes * 60)
        } else {
            return nil
        }
        guard index == scalars.count else { return nil }

        let days = daysFromCivil(year: year, month: month, day: day)
        let wallSeconds = days * 86_400 + hour * 3_600 + minute * 60 + second
        let epoch = Double(wallSeconds - offset) + Double(nanos) / 1_000_000_000
        return StrictInstant(date: Date(timeIntervalSince1970: epoch), offsetSeconds: offset)
    }

    public func matches(zoneId: String) -> Bool {
        guard let zone = TimeZone(identifier: zoneId) else { return false }
        return zone.secondsFromGMT(for: date) == offsetSeconds
    }

    static func daysInMonth(year: Int, month: Int) -> Int {
        switch month {
        case 1, 3, 5, 7, 8, 10, 12: 31
        case 4, 6, 9, 11: 30
        default: (year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)) ? 29 : 28
        }
    }

    static func daysFromCivil(year: Int, month: Int, day: Int) -> Int {
        let y = month <= 2 ? year - 1 : year
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }
}
