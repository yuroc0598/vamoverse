import Foundation

public enum TodoLayout {
    public static let coachAvatarSize: Double = 20
    public static let coachAvatarGap: Double = 12

    public static func heading(cardCount: Int, coach: Bool) -> String {
        guard cardCount > 0 else { return "To do" }
        return coach ? "To do (\(cardCount))" : "To do · \(cardCount)"
    }
}
