import Foundation

public enum GroupPlanText {
    public static let empty = "No plan yet"

    public static func shown(_ plan: String?) -> String {
        let text = plan?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return text.isEmpty ? empty : text
    }
}

public enum AnnouncementRowLook {
    public static let avatarSize = 36.0
    public static let avatarGap = 12.0
    public static let minHeight = 44.0
}
