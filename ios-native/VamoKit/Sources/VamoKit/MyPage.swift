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

    public static func startCoachingEligible(isProvider: Bool, adultConfirmed: Bool, page: MePage?) -> Bool {
        !isProvider && adultConfirmed && hasNoManagedChildren(page)
    }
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

    public static func accepts(started: StartCoachingKey?, current: StartCoachingKey?, page: MePage?) -> Bool {
        guard let started, started == current else { return false }
        return MyPage.hasNoManagedChildren(page)
    }
}

