import Foundation

public enum CalendarSyncCopy {
    public static let appleHeading = "Apple Calendar"
    public static let googleHeading = "Google Calendar"
    public static let outlookHeading = "Outlook"
    public static let outlookInstruction = "Copy the link. In Outlook on the web, go to Calendar → Add calendar → Subscribe from web, then paste it."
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
