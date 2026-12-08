import Foundation

/// Native QA business-time seam (UX6.1; CTO-approved, source and tests only). It is only ever installed by the app's nonproduction simulator
/// gate (`AppClock`); with no clock installed every accessor is exactly the system clock, zone and calendar. Authentication/OTP, toast and
/// elapsed timers never read it.
public struct BusinessClock: Sendable, Equatable {
    public let anchor: Date
    public let launch: Date
    public let timeZone: TimeZone

    public init(anchor: Date, launch: Date, timeZone: TimeZone) { self.anchor = anchor; self.launch = launch; self.timeZone = timeZone }

    /// The fixture instant, advancing in real time from the moment the clock was installed.
    public func now(system: Date = Date()) -> Date { anchor.addingTimeInterval(system.timeIntervalSince(launch)) }

    public var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = Locale(identifier: "en_US")
        return calendar
    }
}

public enum BusinessClockLaunch {
    public static let nowKey = "-VamoFixtureBusinessNow"
    public static let zoneKey = "-VamoFixtureTimeZone"
    public static let approvedBundleIdentifier = "com.vamoverse.app.dev"

    public enum Outcome: Sendable, Equatable {
        case disabled
        case active(BusinessClock)
        case rejected(String)
    }

    public static func value(of key: String, in arguments: [String]) -> String? {
        guard let index = arguments.firstIndex(of: key), arguments.index(after: index) < arguments.endIndex else { return nil }
        return arguments[arguments.index(after: index)]
    }

    /// `fixtureBuild` is true only in the simulator build compiled with the dedicated fixture-clock define; anywhere else the launch values are
    /// ignored entirely. Even then the clock only activates for the exact approved dev bundle; a different bundle with the values present is refused.
    public static func resolve(arguments: [String], fixtureBuild: Bool, bundleIdentifier: String?, systemNow: Date = Date()) -> Outcome {
        guard fixtureBuild else { return .disabled }
        let hasNow = arguments.contains(nowKey)
        let hasZone = arguments.contains(zoneKey)
        if !hasNow && !hasZone { return .disabled }
        guard bundleIdentifier == approvedBundleIdentifier else { return .rejected("the fixture clock is only available to \(approvedBundleIdentifier)") }
        guard hasNow, hasZone, let rawNow = value(of: nowKey, in: arguments), let rawZone = value(of: zoneKey, in: arguments) else {
            return .rejected("both \(nowKey) and \(zoneKey) are required with a value")
        }
        guard let anchor = strictInstant(rawNow) else { return .rejected("\(nowKey) must be a UTC instant like 2026-12-01T00:25:00Z") }
        guard let zone = TimeZone(identifier: rawZone), zone.identifier == rawZone else { return .rejected("\(zoneKey) must be an IANA zone identifier") }
        return .active(BusinessClock(anchor: anchor, launch: systemNow, timeZone: zone))
    }

    static func strictInstant(_ text: String) -> Date? {
        guard text.count == 20, text.hasSuffix("Z"), text.dropFirst(10).first == "T" else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        guard let date = formatter.date(from: text), formatter.string(from: date) == text else { return nil }
        return date
    }
}

public enum Business {
    private final class Box: @unchecked Sendable {
        let lock = NSLock()
        var clock: BusinessClock?
    }

    private static let box = Box()

    public static var clock: BusinessClock? {
        box.lock.lock()
        defer { box.lock.unlock() }
        return box.clock
    }

    public static func install(_ clock: BusinessClock?) {
        box.lock.lock()
        box.clock = clock
        box.lock.unlock()
    }

    public static func now() -> Date { clock?.now() ?? Date() }

    public static var timeZone: TimeZone { clock?.timeZone ?? .current }

    public static var calendar: Calendar { clock?.calendar ?? .current }
}
