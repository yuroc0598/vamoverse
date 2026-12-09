import Foundation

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
    public static func mayRead(isProvider: Bool, signedIn: Bool) -> Bool { isProvider && signedIn }

    public static func showsActions(_ context: PlayerClientContext?) -> Bool { context?.client != nil }

    public static func prepaid(_ context: PlayerClientContext?) -> ClientDetail.Prepaid? {
        guard let prepaid = context?.client?.prepaid, !prepaid.rows.isEmpty else { return nil }
        return prepaid
    }

    public static let inviteLabel = "Invite"
    public static let messageLabel = "Message"

    public static func isCurrent(loadedFor: String?, userId: String) -> Bool { loadedFor == userId }
}
