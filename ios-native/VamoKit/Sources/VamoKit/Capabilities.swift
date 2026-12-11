import Foundation

public struct AppCapabilities: Codable, Sendable, Equatable {
    public var connector: Bool
    public var eventDetails: Bool
    public var privacy: Bool
    public var reportV3: Bool

    public static let off = AppCapabilities(connector: false, eventDetails: false, privacy: false, reportV3: false)

    public init(connector: Bool = false, eventDetails: Bool = false, privacy: Bool = false, reportV3: Bool = false) {
        self.connector = connector
        self.eventDetails = eventDetails
        self.privacy = privacy
        self.reportV3 = reportV3
    }

    public init(from decoder: Decoder) throws {
        let c = try? decoder.container(keyedBy: Keys.self)
        connector = (try? c?.decodeIfPresent(Bool.self, forKey: .connector)) ?? false
        eventDetails = (try? c?.decodeIfPresent(Bool.self, forKey: .eventDetails)) ?? false
        privacy = (try? c?.decodeIfPresent(Bool.self, forKey: .privacy)) ?? false
        reportV3 = (try? c?.decodeIfPresent(Bool.self, forKey: .reportV3)) ?? false
    }

    private enum Keys: String, CodingKey { case connector, eventDetails, privacy, reportV3 }
}

public enum AppFeature: Sendable {
    case connector
    case eventDetails
    case reportV3
}

extension Command where Input == NoInput, Output == AppCapabilities {
    public static var appCapabilities: Self { .init("app.capabilities") }
}
