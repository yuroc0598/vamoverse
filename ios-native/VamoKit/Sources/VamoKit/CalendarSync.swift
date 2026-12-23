import Foundation

public enum CalendarSyncCopy {
    public static let appleHeading = "Apple Calendar"
    public static let googleHeading = "Google Calendar"
    public static let outlookHeading = "Outlook"
    public static let outlookInstruction = "Copy the link. In Outlook on the web, go to Calendar → Add calendar → Subscribe from web, then paste it."
    public static let notConnected = "Not connected"
    public static let connected = "Connected"
    public static let subscribed = "Subscribed"
    public static let connect = "Connect"
    public static let `switch` = "Switch"
    public static let disconnect = "Disconnect"
    public static let chooseCalendar = "Choose calendar"
    public static let copyLink = "Copy link"
}

public struct CalendarSyncLinks: Equatable, Sendable {
    public let apple: URL
    public let google: URL
    public let outlookCopy: URL

    public init(feed: CalendarFeed) {
        apple = feed.webcalUrl
        google = feed.googleUrl
        outlookCopy = feed.httpsUrl
    }
}

public enum CalendarSyncProvider: String, CaseIterable, Sendable, Identifiable {
    case apple, google, outlook

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .apple: CalendarSyncCopy.appleHeading
        case .google: CalendarSyncCopy.googleHeading
        case .outlook: CalendarSyncCopy.outlookHeading
        }
    }
}

extension CalendarSyncCopy {
    public static let done = "Done"
    public static let disconnectTitle = "Disconnect calendar?"
    public static let disconnectMessage = "Your bookings stay in Vamoverse."
    public static let back = "Back"
    public static let connectedToast = "Calendar connected."
    public static let disconnectedToast = "Calendar disconnected."
    public static let accessOff = "Calendar access is off. Turn it on in Settings to choose a calendar."
    public static let googleInstruction = "In Google Calendar, go to Other calendars → + → From URL, then paste it."
    public static let noCalendars = "No calendars available."

    public static func connectedLabel(_ name: String) -> String { "Connected · \(name)" }
}

public struct CalendarDeviceCalendar: Sendable, Equatable, Identifiable, Hashable {
    public let id: String
    public let title: String

    public init(id: String, title: String) {
        self.id = id
        self.title = title
    }
}

public enum ProviderFeedState: String, Decodable, Sendable, Equatable {
    case disconnected
    case linkReady = "link_ready"
    case subscribed
}

public struct ProviderFeedStatus: Decodable, Sendable, Equatable {
    public let feeds: [ProviderFeed]

    public struct ProviderFeed: Decodable, Sendable, Equatable {
        public let provider: String
        public let state: ProviderFeedState
    }

    public func state(of provider: CalendarSyncProvider) -> ProviderFeedState {
        feeds.first { $0.provider == provider.rawValue }?.state ?? .disconnected
    }
}

public struct ProviderFeedInput: Encodable, Sendable, Equatable {
    public let provider: String

    public init(provider: CalendarSyncProvider) {
        self.provider = provider.rawValue
    }
}

public struct ProviderFeedLink: Decodable, Sendable, Equatable {
    public let provider: String
    public let state: ProviderFeedState
    public let httpsUrl: URL
}

extension Call where Input == NoInput, Output == ProviderFeedStatus { public static var getCalendarFeeds: Self { .init(.getCalendarFeeds) } }

public struct DisconnectedFeed: Decodable, Sendable, Equatable {
    public let provider: String
    public let state: String
}
extension Call where Input == ProviderFeedInput, Output == DisconnectedFeed { public static var disconnectCalendarFeed: Self { .init(.disconnectCalendarFeed) } }
extension Call where Input == ProviderFeedInput, Output == ProviderFeedLink { public static var connectCalendarFeed: Self { .init(.connectCalendarFeed) } }

extension ProviderFeedLink: Identifiable {
    public var id: String { provider }
}
