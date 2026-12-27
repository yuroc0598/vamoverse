import Foundation

public struct Account: Codable, Sendable, Equatable {
    public let userId: String
    public let email: String?
    public let phone: String?
    public let phoneText: String?
    public let displayName: String
    public let username: String?
    public let isAdmin: Bool
    public let adultConfirmed: Bool
    public let onboarded: Bool
    public let playerId: String
    public let providerId: String?
    public let phoneVerified: Bool?
    public let needsRatingOrTier: Bool?
    public let canSkipLevel: Bool?
    public let setupOpen: Bool?
    public let next: String?
    public let hasPassword: Bool?
    public let resettingPassword: Bool?
    public let tabs: [TabItem]?
    public let iconCount: Int?

    public var mustVerifyPhone: Bool { phoneVerified == false }
    public var mustSetLevel: Bool { needsRatingOrTier == true && setupOpen != true }

    public var isProvider: Bool { providerId != nil }
    public var firstName: String { String(displayName.split(separator: " ").first ?? Substring(displayName)) }
}

public struct TabItem: Codable, Sendable, Equatable, Hashable {
    public let key: String
    public let label: String
    public let badge: Int?
}

public struct NotificationsPage: Codable, Sendable, Equatable {
    public let items: [NotificationItem]
    public let unread: Int
}

public struct NotificationItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let title: String
    public let body: String
    public let link: String?
    public let readAt: Date?
    public let createdAt: Date
}

public struct NotificationsInput: Encodable, Sendable {
    public let limit: Int?
    public init(limit: Int? = nil) { self.limit = limit }
}
