import Foundation

/// Frame 57 (Find → an adult profile as the teaching coach): the provider-only `players.clientContext { userId }` read. It decides only whether to
/// show Invite, Message and the PREPAID card; every action re-checks its own permission. `client: null` means "not this coach's active client".
public struct PlayerClientContextInput: Encodable, Sendable, Equatable {
    public let userId: String
    public init(userId: String) { self.userId = userId }
}

public struct PlayerClientContext: Decodable, Sendable, Equatable {
    public struct Client: Decodable, Sendable, Equatable {
        public let playerId: String
        public let prepaid: ClientDetail.Prepaid?
    }

    public let client: Client?
}

extension Command where Input == PlayerClientContextInput, Output == PlayerClientContext {
    public static var playersClientContext: Self { .init("players.clientContext") }
}

public enum PlayerClientContextRules {
    /// Only a provider ever asks; everyone else never makes the call and never sees coach controls.
    public static func mayRead(isProvider: Bool, signedIn: Bool) -> Bool { isProvider && signedIn }

    /// Frame 57 shows the filled Invite, the outlined Message and (when there is spendable credit) PREPAID, only for an authorized client.
    public static func showsActions(_ context: PlayerClientContext?) -> Bool { context?.client != nil }

    public static func prepaid(_ context: PlayerClientContext?) -> ClientDetail.Prepaid? {
        guard let prepaid = context?.client?.prepaid, !prepaid.rows.isEmpty else { return nil }
        return prepaid
    }

    public static let inviteLabel = "Invite"
    public static let messageLabel = "Message"

    /// A context belongs to exactly one (viewer scope, target user); anything else is stale and must not render.
    public static func isCurrent(loadedFor: String?, userId: String) -> Bool { loadedFor == userId }
}
