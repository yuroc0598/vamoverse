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
