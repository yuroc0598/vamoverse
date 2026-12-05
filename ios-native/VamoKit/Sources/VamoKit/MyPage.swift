import Foundation

public enum MyPage {
    public static let addRatingPrompt = "Add your rating"

    public static func ownRating(_ detail: String?) -> String? {
        let text = detail?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return text.isEmpty || text == addRatingPrompt ? nil : text
    }

    public static func hasNoManagedChildren(_ page: MePage?) -> Bool {
        guard let page else { return false }
        return page.groups.first { $0.key == "settings" }?.rows.contains { $0.key == "addChild" } == true
    }

    public static func hasManagedChildren(_ page: MePage?) -> Bool {
        page?.groups.contains { $0.key == "family" } == true
    }

    public static func role(_ page: MePage?) -> MyPageRole? {
        guard let page else { return nil }
        switch (hasNoManagedChildren(page), hasManagedChildren(page)) {
        case (true, false): return .player
        case (false, true): return .parent
        default: return nil
        }
    }

    public static func startCoachingEligible(isProvider: Bool, adultConfirmed: Bool, page: MePage?) -> Bool {
        !isProvider && adultConfirmed && role(page) == .player
    }
}

public enum MyPageRole: String, Sendable {
    case player = "Player"
    case parent = "Parent"
}

public struct MyPageVerdict: Equatable, Sendable {
    public let key: StartCoachingKey
    public let role: MyPageRole?
    public let startCoaching: Bool
}

public struct StartCoachingKey: Hashable, Sendable {
    public let userId: String
    public let generation: Int
    public let visit: Int
    public let dataVersion: Int
}

public enum StartCoachingGate {
    public static func key(userId: String?, generation: Int, confirmedGeneration: Int, onboarded: Bool, next: String?, choosingPassword: Bool,
                           adultConfirmed: Bool, isProvider: Bool, visit: Int, dataVersion: Int) -> StartCoachingKey? {
        guard let userId, confirmedGeneration == generation, onboarded, (next ?? "done") == "done", !choosingPassword,
              adultConfirmed, !isProvider else { return nil }
        return StartCoachingKey(userId: userId, generation: generation, visit: visit, dataVersion: dataVersion)
    }

    public static func verdict(started: StartCoachingKey?, current: StartCoachingKey?, page: MePage?) -> MyPageVerdict? {
        guard let started, started == current, let page else { return nil }
        let role = MyPage.role(page)
        return MyPageVerdict(key: started, role: role, startCoaching: role == .player)
    }

    public static func accepts(started: StartCoachingKey?, current: StartCoachingKey?, page: MePage?) -> Bool {
        verdict(started: started, current: current, page: page)?.startCoaching == true
    }
}
