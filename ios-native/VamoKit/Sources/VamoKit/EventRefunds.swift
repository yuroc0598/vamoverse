import Foundation

public struct EventRefundsInput: Encodable, Sendable {
    public let eventId: String

    public init(eventId: String) {
        self.eventId = eventId
    }
}

public struct EventRefundDay: Decodable, Sendable {
    public let dayId: String?
    public let dayLabel: String?
    public let reason: String?
    public let perCamperCents: Int?
    public let headline: String
}

public struct EventRefundMarkSent: Decodable, Sendable {
    public let title: String
    public let body: String
    public let button: String
    public let command: String
    public let request: TodoList.ActionRequest
}

public struct EventRefundRow: Decodable, Sendable, Identifiable {
    public let registrationId: String
    public let refundId: String?
    public let playerName: String
    public let parentName: String
    public let photoUrl: String?
    public let amountCents: Int
    public let feeCents: Int
    public let way: String
    public let state: String
    public let sentAt: Date?
    public let line: String
    public let owesCents: Int
    public let markSent: EventRefundMarkSent?

    public var id: String { registrationId }
}

public struct EventRefundSums: Decodable, Sendable {
    public let autoBackCents: Int
    public let toSendCents: Int
}

public struct EventRefunds: Decodable, Sendable {
    public let eventId: String
    public let title: String
    public let wholeCancelled: Bool
    public let headline: String?
    public let refundsLine: String?
    public let days: [EventRefundDay]
    public let rows: [EventRefundRow]
    public let sums: EventRefundSums
}

extension Call where Input == EventRefundsInput, Output == EventRefunds {
    public static var getEventRefunds: Self { .init(.getEventRefunds) }
}

public enum EventRefundCopy {
    public static let title = "Refunds"
    public static let back = "Back"
    public static let empty = "No cancelled days."

    public static func sentNotice(parentName: String) -> String {
        let first = parentName.split(separator: " ").first.map(String.init) ?? parentName
        return "\(first) is told."
    }
}
