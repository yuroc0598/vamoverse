import Foundation

public enum DirectSettingsSpec {
    public static let iconColumn = 24.0
    public static let iconGap = 12.0
    public static let rowInset = 16.0
    public static let rowMinHeight = 53.0
    public static var separatorLeading: Double { rowInset + iconColumn + iconGap }
    public static let muteIcon = "bell.slash"
    public static let blockIcon = "shield"
    public static let reportIcon = "flag"
    public static let legacyBlockIcon = "hand.raised"
}

public enum DirectSettingsIcons {
    public static func name(for action: DirectAction, light: Bool) -> String {
        switch action {
        case .report: DirectSettingsSpec.reportIcon
        case .block, .unblock: light ? DirectSettingsSpec.blockIcon : DirectSettingsSpec.legacyBlockIcon
        }
    }
}

public struct DirectSettingsPosition: Sendable, Equatable {
    public let isFirst: Bool
    public let isLast: Bool
    public init(isFirst: Bool, isLast: Bool) { self.isFirst = isFirst; self.isLast = isLast }
}

public enum DirectSettingsLayout {
    public struct Positions: Sendable, Equatable {
        public let mute: DirectSettingsPosition?
        public let actions: [DirectAction: DirectSettingsPosition]
    }

    public static func positions(hasMute: Bool, actions: [DirectAction]) -> Positions {
        var unique: [DirectAction] = []
        for action in actions where !unique.contains(action) { unique.append(action) }
        let total = (hasMute ? 1 : 0) + unique.count
        var index = 0
        func next() -> DirectSettingsPosition {
            defer { index += 1 }
            return DirectSettingsPosition(isFirst: index == 0, isLast: index == total - 1)
        }
        let mute = hasMute ? next() : nil
        var placed: [DirectAction: DirectSettingsPosition] = [:]
        for action in unique { placed[action] = next() }
        return Positions(mute: mute, actions: placed)
    }
}
