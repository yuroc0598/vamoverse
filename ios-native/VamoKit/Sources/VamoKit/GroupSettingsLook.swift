import Foundation

public enum GroupSettingsLook {
    public enum Mark: Sendable, Equatable {
        case none
        case empty
        case selected
    }

    public static let selectedFill = EmeraldPearl.tintMint
    public static let selectedBorder = EmeraldPearl.green
    public static let selectedBorderWidth = 1.5
    public static let markSize = 20.0
    public static let markStroke = 1.5
    public static let markEmptyStroke = EmeraldPearl.sage
    public static let markSelectedFill = EmeraldPearl.green
    public static let markInk = EmeraldPearl.white
    public static let rowMinHeight = 48.0
    public static let rowGap = 12.0
    public static let summaryGap = 2.0
    public static let subtitleHorizontalPadding = 20.0

    public static func mark(light: Bool, hasChoice: Bool, selected: Bool) -> Mark {
        guard light && hasChoice else { return .none }
        return selected ? .selected : .empty
    }

    public static func trailingCheck(light: Bool, hasChoice: Bool, selected: Bool) -> Bool {
        selected && !(light && hasChoice)
    }

    public static func highlighted(light: Bool, selected: Bool) -> Bool { light && selected }

    public static func summaryBelow(light: Bool) -> Bool { light }

    public static func subtitle(title: String, light: Bool) -> String? {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return light && !trimmed.isEmpty ? trimmed : nil
    }
}
