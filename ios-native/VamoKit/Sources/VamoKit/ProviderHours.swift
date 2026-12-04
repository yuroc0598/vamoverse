import Foundation

public struct HoursBlock: Decodable, Sendable, Equatable, Hashable {
    public let weekday: Int
    public let startTime: String
    public let endTime: String
    public let courtId: String?

    public init(weekday: Int, startTime: String, endTime: String, courtId: String? = nil) {
        self.weekday = weekday
        self.startTime = startTime
        self.endTime = endTime
        self.courtId = courtId
    }
}

public struct ProviderHours: Decodable, Sendable, Equatable {
    public let timezone: String
    public let gapMinutes: Int
    public let hours: [HoursBlock]

    public init(timezone: String, gapMinutes: Int, hours: [HoursBlock]) {
        self.timezone = timezone
        self.gapMinutes = gapMinutes
        self.hours = hours
    }
}

extension Command where Input == NoInput, Output == ProviderHours {
    public static var hoursGet: Self { .init("hours.get") }
}

public enum BookableHoursPresentation: Sendable, Equatable {
    case unavailable
    case notSet(gapMinutes: Int)
    case windows(String, gapMinutes: Int)

    public static func make(from hours: ProviderHours?) -> BookableHoursPresentation {
        guard let hours else { return .unavailable }
        guard let line = BookableHoursLine.text(blocks: hours.hours) else { return .unavailable }
        return line.isEmpty ? .notSet(gapMinutes: hours.gapMinutes) : .windows(line, gapMinutes: hours.gapMinutes)
    }

    public var subtitle: String? {
        switch self {
        case .unavailable: nil
        case .notSet(let gap): "Not set" + BookableHoursLine.gapSuffix(gap)
        case .windows(let line, let gap): line + BookableHoursLine.gapSuffix(gap)
        }
    }
}

public enum BookableHoursLine {
    private static let dayOrder = [1, 2, 3, 4, 5, 6, 0]
    private static let dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    public static func gapSuffix(_ gapMinutes: Int) -> String {
        gapMinutes > 0 ? " · \(gapMinutes) min between lessons" : ""
    }

    static func minutes(_ wallTime: String) -> Int? {
        let parts = wallTime.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count == 2, parts[1].count == 2,
              let hour = Int(parts[0]), let minute = Int(parts[1]),
              (0...23).contains(hour), (0...59).contains(minute) else { return nil }
        return hour * 60 + minute
    }

    static func clock(_ total: Int) -> (text: String, meridiem: String) {
        let hour = total / 60
        let minute = total % 60
        let meridiem = hour >= 12 ? "PM" : "AM"
        let twelve = hour % 12 == 0 ? 12 : hour % 12
        return (minute == 0 ? "\(twelve)" : "\(twelve):\(minute < 10 ? "0" : "")\(minute)", meridiem)
    }

    static func range(_ start: Int, _ end: Int) -> String {
        let from = clock(start)
        let to = clock(end)
        return from.meridiem == to.meridiem ? "\(from.text)–\(to.text) \(to.meridiem)" : "\(from.text) \(from.meridiem)–\(to.text) \(to.meridiem)"
    }

    public static func text(blocks: [HoursBlock]) -> String? {
        var perDay: [Int: [(Int, Int)]] = [:]
        for block in blocks {
            guard (0...6).contains(block.weekday), let start = minutes(block.startTime), let end = minutes(block.endTime), end > start else { return nil }
            perDay[block.weekday, default: []].append((start, end))
        }
        var lines: [(day: Int, text: String)] = []
        for day in dayOrder {
            guard let windows = perDay[day]?.sorted(by: { $0.0 < $1.0 }) else { continue }
            var merged: [(Int, Int)] = []
            for window in windows {
                if let last = merged.last, window.0 < last.1 { return nil }
                if let last = merged.last, window.0 == last.1 { merged[merged.count - 1] = (last.0, window.1) } else { merged.append(window) }
            }
            lines.append((day, merged.map { range($0.0, $0.1) }.joined(separator: ", ")))
        }
        var groups: [(first: Int, last: Int, text: String)] = []
        for line in lines {
            if let group = groups.last, group.text == line.text,
               let lastIndex = dayOrder.firstIndex(of: group.last), let index = dayOrder.firstIndex(of: line.day), index == lastIndex + 1 {
                groups[groups.count - 1].last = line.day
            } else {
                groups.append((line.day, line.day, line.text))
            }
        }
        return groups.map { group in
            (group.first == group.last ? dayNames[group.first] : "\(dayNames[group.first])–\(dayNames[group.last])") + " " + group.text
        }.joined(separator: " · ")
    }
}

public enum CourtsLine {
    public enum Presentation: Sendable, Equatable {
        case unavailable
        case notSet
        case names(String)
    }

    public static func make(from courts: [Court]?) -> Presentation {
        guard let courts else { return .unavailable }
        let names = courts.map(\.name).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        return names.isEmpty ? .notSet : .names(names.joined(separator: ", "))
    }

    public static func subtitle(_ presentation: Presentation) -> String? {
        switch presentation {
        case .unavailable: nil
        case .notSet: "Not set"
        case .names(let text): text
        }
    }
}
