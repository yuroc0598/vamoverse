import Foundation

public struct MoveRequestInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let token: String?
    public init(changeId: String, token: String? = nil) { self.changeId = changeId; self.token = token }
}

public struct MoveChoiceInput: Encodable, Sendable, Equatable {
    public let playerId: String
    public let choice: String
    public init(playerId: String, choice: String) { self.playerId = playerId; self.choice = choice }
}

public struct AnswerMoveInput: Encodable, Sendable, Equatable {
    public let changeId: String
    public let token: String?
    public let version: String
    public let answers: [MoveChoiceInput]
    public init(changeId: String, token: String? = nil, version: String, answers: [MoveChoiceInput]) {
        self.changeId = changeId; self.token = token; self.version = version; self.answers = answers
    }
}

public struct MoveDateRef: Decodable, Sendable, Equatable {
    public let sessionId: String?
    public let dayId: String?
    public let startsAt: Date?
    public let endsAt: Date?
    public let place: String?
}

public struct MoveAnswersResult: Decodable, Sendable, Equatable {
    public let card: MoveCard
    public let movedDates: [MoveDateRef]

    private enum Keys: String, CodingKey { case card, movedDates }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        card = try c.decode(MoveCard.self, forKey: .card)
        movedDates = (try? c.decodeIfPresent([MoveDateRef].self, forKey: .movedDates)) ?? []
    }
}

extension Call where Input == MoveRequestInput, Output == MoveCard { public static var getMoveRequest: Self { .init(.getMoveRequest) } }
extension Call where Input == AnswerMoveInput, Output == MoveAnswersResult { public static var answerMoveRequest: Self { .init(.answerMoveRequest) } }

public enum MoveAnswerTransport {
    public static func send(api: APIClient, card: MoveCard, answers: [MoveChoiceInput], token: String?) async throws(APIError) -> MoveAnswersResult {
        try await api.run(.answerMoveRequest, AnswerMoveInput(changeId: card.changeId, token: token, version: card.version, answers: answers), idempotencyKey: UUID().uuidString.lowercased())
    }
}

public enum MoveConflict {    public static func isConflict(_ error: APIError) -> Bool {
        error.code == "conflict"
    }

    public static func card(from error: APIError) -> MoveCard? {
        value(from: error, key: "card")
    }

    public static func value<T: Decodable>(from error: APIError, key: String) -> T? {
        guard let details = error.details, let raw = details[key] else { return nil }
        guard let data = try? JSONEncoder().encode(raw) else { return nil }
        return try? VamoJSON.decoder().decode(T.self, from: data)
    }
}
