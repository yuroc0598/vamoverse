import Foundation

public struct SessionInvitee: Codable, Sendable, Equatable, Hashable {
    public let bookingId: String?
    public let inviteId: String?
    public let name: String?
    public let kid: String?
    public let phone: String?

    public init(bookingId: String? = nil, inviteId: String? = nil, name: String? = nil, kid: String? = nil, phone: String? = nil) {
        self.bookingId = bookingId
        self.inviteId = inviteId
        self.name = name
        self.kid = kid
        self.phone = phone
    }

    public var banner: String? {
        if let phone, !phone.isEmpty { return "Invite texted to \(phone). Waiting for them to join." }
        guard let name, !name.isEmpty else { return nil }
        if let kid, !kid.isEmpty { return "Invite sent to \(name) for \(kid). Waiting for an answer." }
        return "Invite sent to \(name). Waiting for an answer."
    }

    public var subject: String? { kid?.isEmpty == false ? kid : name }
}
