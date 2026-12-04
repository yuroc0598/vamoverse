import Foundation

public enum AppIconBadge {
    public static func count(iconCount: Int?) -> Int? {
        guard let iconCount else { return nil }
        return max(0, iconCount)
    }
}
