import Foundation

public struct NotificationPreferences: Codable, Equatable, Sendable {
    public var messages: Bool
    public var groupUpdates: Bool
    public var bookings: Bool
    public var payments: Bool
    public var invites: Bool
    public var reminder24h: Bool
    public var reminder2h: Bool
    public var quietHours: Bool
    public var quietFrom: String
    public var quietTo: String

    public static let defaults = NotificationPreferences(
        messages: true, groupUpdates: true, bookings: true, payments: true, invites: true,
        reminder24h: true, reminder2h: true, quietHours: false, quietFrom: "22:00", quietTo: "07:00")

    public func applying(_ patch: NotificationPreferencesPatch) -> NotificationPreferences {
        var next = self
        if let value = patch.messages { next.messages = value }
        if let value = patch.groupUpdates { next.groupUpdates = value }
        if let value = patch.bookings { next.bookings = value }
        if let value = patch.payments { next.payments = value }
        if let value = patch.invites { next.invites = value }
        if let value = patch.reminder24h { next.reminder24h = value }
        if let value = patch.reminder2h { next.reminder2h = value }
        if let value = patch.quietHours { next.quietHours = value }
        if let value = patch.quietFrom { next.quietFrom = value }
        if let value = patch.quietTo { next.quietTo = value }
        return next
    }

    public var quietSummary: String {
        quietHours ? "\(Self.displayTime(quietFrom)) – \(Self.displayTime(quietTo))" : NotificationPreferenceCopy.off
    }

    public var remindersSummary: String {
        let on = [reminder24h ? "24 hours" : nil, reminder2h ? "2 hours" : nil].compactMap { $0 }
        return on.isEmpty ? NotificationPreferenceCopy.off : on.joined(separator: " and ") + " before"
    }

    public static func minutes(_ clock: String) -> Int? {
        let parts = clock.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count == 2, parts[1].count == 2, let hour = Int(parts[0]), let minute = Int(parts[1]), (0..<24).contains(hour), (0..<60).contains(minute) else { return nil }
        return hour * 60 + minute
    }

    public static func clock(minutes: Int) -> String {
        let wrapped = ((minutes % 1440) + 1440) % 1440
        return String(format: "%02d:%02d", wrapped / 60, wrapped % 60)
    }

    public static func displayTime(_ clock: String) -> String {
        guard let total = minutes(clock) else { return clock }
        let hour = total / 60
        let shown = hour % 12 == 0 ? 12 : hour % 12
        return String(format: "%d:%02d %@", shown, total % 60, hour < 12 ? "AM" : "PM")
    }
}

public struct NotificationPreferencesPatch: Encodable, Sendable, Equatable {
    public var messages: Bool?
    public var groupUpdates: Bool?
    public var bookings: Bool?
    public var payments: Bool?
    public var invites: Bool?
    public var reminder24h: Bool?
    public var reminder2h: Bool?
    public var quietHours: Bool?
    public var quietFrom: String?
    public var quietTo: String?

    public init(messages: Bool? = nil, groupUpdates: Bool? = nil, bookings: Bool? = nil, payments: Bool? = nil, invites: Bool? = nil,
                reminder24h: Bool? = nil, reminder2h: Bool? = nil, quietHours: Bool? = nil, quietFrom: String? = nil, quietTo: String? = nil) {
        self.messages = messages; self.groupUpdates = groupUpdates; self.bookings = bookings; self.payments = payments; self.invites = invites
        self.reminder24h = reminder24h; self.reminder2h = reminder2h; self.quietHours = quietHours; self.quietFrom = quietFrom; self.quietTo = quietTo
    }
}

extension Call where Input == NoInput, Output == NotificationPreferences { public static var getNotificationPreferences: Self { .init(.getNotificationPreferences) } }

extension Call where Input == NotificationPreferencesPatch, Output == NotificationPreferences { public static var updateNotificationPreferences: Self { .init(.updateNotificationPreferences) } }

public enum NotificationActivity: Int, CaseIterable, Sendable {
    case messages, groupUpdates, bookings, payments, invites

    public var title: String {
        switch self {
        case .messages: "Messages"
        case .groupUpdates: "Group updates"
        case .bookings: "Bookings & changes"
        case .payments: "Payments"
        case .invites: "Invites & requests"
        }
    }

    public func isOn(in preferences: NotificationPreferences) -> Bool {
        switch self {
        case .messages: preferences.messages
        case .groupUpdates: preferences.groupUpdates
        case .bookings: preferences.bookings
        case .payments: preferences.payments
        case .invites: preferences.invites
        }
    }

    public func patch(_ on: Bool) -> NotificationPreferencesPatch {
        switch self {
        case .messages: NotificationPreferencesPatch(messages: on)
        case .groupUpdates: NotificationPreferencesPatch(groupUpdates: on)
        case .bookings: NotificationPreferencesPatch(bookings: on)
        case .payments: NotificationPreferencesPatch(payments: on)
        case .invites: NotificationPreferencesPatch(invites: on)
        }
    }
}

public enum NotificationPreferenceCopy {
    public static let deliveryHeading = "Delivery"
    public static let activityHeading = "Activity"
    public static let timingHeading = "Timing"
    public static let remindersTitle = "Reminders"
    public static let reminder24hTitle = "24 hours before"
    public static let reminder2hTitle = "2 hours before"
    public static let quietTitle = "Quiet hours"
    public static let quietFromTitle = "From"
    public static let quietToTitle = "To"
    public static let off = "Off"
}
