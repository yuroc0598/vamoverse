import Foundation

public enum CardSide {
    static let joinCoachActions: Set<String> = ["accept", "add_to_waitlist", "decline"]
    static let joinFamilyActions: Set<String> = ["take_back", "review", "ask_again"]
    static let lessonCoachActions: Set<String> = ["pick_time", "add_to_waitlist", "decline", "remove"]
    static let lessonFamilyActions: Set<String> = ["take_back"]

    public static func joinViewerIsCoach(card: JoinCard, readerName: String?, askerName: String?, fallbackIsProvider: Bool) -> Bool {
        byName(playerName: card.player.name, coachName: card.coachName, readerName: readerName)
            ?? byAsker(readerName: readerName, askerName: askerName)
            ?? byAllowed(card.allowed, coachActions: joinCoachActions, familyActions: joinFamilyActions)
            ?? fallbackIsProvider
    }

    public static func chatAskerName(coachName: String, readerName: String?, peerLabel: String?, peerFirstName: String?) -> String? {
        if let peer = peerLabel, !peer.isEmpty, !coachName.isEmpty, peer == coachName { return readerName }
        return peerFirstName
    }

    public static func lessonViewerIsCoach(card: LessonCard, readerProviderId: String?, fallbackIsProvider: Bool) -> Bool {
        byProvider(cardCoachProviderId: card.coach.providerId, readerProviderId: readerProviderId)
            ?? byAllowed(card.allowed, coachActions: lessonCoachActions, familyActions: lessonFamilyActions)
            ?? fallbackIsProvider
    }

    public static func moveViewerIsCoach(card: MoveCard, readerUserId: String?, fallbackIsProvider: Bool) -> Bool {
        byFamily(readerUserId: readerUserId, familyUserIds: card.players.compactMap { $0.family?.userId })
            ?? fallbackIsProvider
    }

    public static func inviteViewerIsCoach(card: InviteCard, readerPlayerId: String?, readerName: String?, fallbackIsProvider: Bool) -> Bool {
        if let playerId = readerPlayerId, !playerId.isEmpty,
           let forPlayer = card.forPlayer, forPlayer.playerId == playerId {
            return false
        }
        return byInviter(inviterName: card.invitedBy, readerName: readerName) ?? fallbackIsProvider
    }

    static func byProvider(cardCoachProviderId: String?, readerProviderId: String?) -> Bool? {
        guard let card = cardCoachProviderId, !card.isEmpty,
              let reader = readerProviderId, !reader.isEmpty else { return nil }
        return card == reader
    }

    static func byAllowed(_ allowed: [String], coachActions: Set<String>, familyActions: Set<String>) -> Bool? {
        let set = Set(allowed)
        if !set.isDisjoint(with: familyActions) { return false }
        if !set.isDisjoint(with: coachActions) { return true }
        return nil
    }

    static func byName(playerName: String, coachName: String, readerName: String?) -> Bool? {
        guard let reader = readerName, !reader.isEmpty else { return nil }
        if !coachName.isEmpty, reader == coachName { return true }
        if !playerName.isEmpty, reader == playerName { return false }
        return nil
    }

    static func byAsker(readerName: String?, askerName: String?) -> Bool? {
        guard let reader = readerName, !reader.isEmpty,
              let asker = askerName, !asker.isEmpty else { return nil }
        return reader == asker ? false : nil
    }

    static func byFamily(readerUserId: String?, familyUserIds: [String]) -> Bool? {
        guard let reader = readerUserId, !reader.isEmpty, !familyUserIds.isEmpty else { return nil }
        return familyUserIds.contains(reader) ? false : true
    }

    static func byInviter(inviterName: String, readerName: String?) -> Bool? {
        guard let reader = readerName, !reader.isEmpty, !inviterName.isEmpty else { return nil }
        return JoinCardFormat.first(inviterName) == JoinCardFormat.first(reader)
    }
}
