import Foundation

public enum GroupDetailsLook {
    public enum FactLayout: Sendable, Equatable {
        case sideBySide
        case stacked

        public static func of(light: Bool, accessibilitySize: Bool) -> FactLayout { light && !accessibilitySize ? .sideBySide : .stacked }
    }

    public static func subtitle(_ passed: String?) -> String? {
        guard let text = passed?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    public static let factGap = 16.0
    public static let announceFill = EmeraldPearl.green
    public static let announceInk = EmeraldPearl.white
    public static let announceMinHeight = 44.0
    public static let announceMinWidth = 44.0
    public static let announceHorizontalPadding = 16.0
    public static let announceCorner = 10.0

    /// The principal title is capped so a long group name cannot squeeze the
    /// trailing Edit pill into the iOS 26 toolbar overflow menu.
    public static let titleMaxWidth = 200.0
}
