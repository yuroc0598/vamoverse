import Foundation

public struct RepeatedHourLabels: Sendable {
    public let timeZone: TimeZone

    private static let neighborhood: TimeInterval = 86_400

    public init(timeZone: TimeZone) {
        self.timeZone = timeZone
    }

    public init?(identifier: String) {
        guard let zone = TimeZone(identifier: identifier) else { return nil }
        self.timeZone = zone
    }

    public func isAmbiguous(_ instant: Date) -> Bool {
        let here = timeZone.secondsFromGMT(for: instant)
        let neighbors = [instant.addingTimeInterval(-Self.neighborhood), instant.addingTimeInterval(Self.neighborhood)]
        for neighbor in neighbors {
            let other = timeZone.secondsFromGMT(for: neighbor)
            guard other != here else { continue }
            let twin = instant.addingTimeInterval(TimeInterval(here - other))
            if timeZone.secondsFromGMT(for: twin) == other { return true }
        }
        return false
    }

    public func offsetText(_ instant: Date) -> String? {
        isAmbiguous(instant) ? Self.offsetText(seconds: timeZone.secondsFromGMT(for: instant)) : nil
    }

    public func label(_ ordinary: String, at instant: Date) -> String {
        guard let offset = offsetText(instant) else { return ordinary }
        return "\(ordinary) \(offset)"
    }

    public func time(_ instant: Date) -> String {
        label(VamoFormat.time(instant, timeZone: timeZone.identifier), at: instant)
    }

    public func range(from start: Date, to end: Date) -> String {
        "\(time(start)) – \(time(end))"
    }

    public func range(startText: String, start: Date, endText: String, end: Date) -> String {
        "\(label(startText, at: start)) – \(label(endText, at: end))"
    }

    public static func offsetText(seconds: Int) -> String {
        guard seconds != 0 else { return "GMT" }
        let sign = seconds < 0 ? "\u{2212}" : "+"
        let total = abs(seconds) / 60
        let hours = total / 60
        let minutes = total % 60
        return minutes == 0 ? "GMT\(sign)\(hours)" : "GMT\(sign)\(hours):\(minutes < 10 ? "0" : "")\(minutes)"
    }
}
