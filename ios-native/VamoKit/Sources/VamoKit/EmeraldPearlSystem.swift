import Foundation

public struct EPColor: Equatable, Sendable {
    public let hex: Int
    public let alpha: Double

    public init(_ hex: Int, alpha: Double = 1) {
        self.hex = hex
        self.alpha = alpha
    }

    public var red: Int { (hex >> 16) & 0xFF }
    public var green: Int { (hex >> 8) & 0xFF }
    public var blue: Int { hex & 0xFF }

    public func flattened(over background: Int) -> Int {
        guard alpha < 1 else { return hex }
        func channel(_ foreground: Int, _ behind: Int) -> Int { Int((Double(foreground) * alpha + Double(behind) * (1 - alpha)).rounded(.toNearestOrAwayFromZero)) }
        let behind = EPColor(background)
        return channel(red, behind.red) << 16 | channel(green, behind.green) << 8 | channel(blue, behind.blue)
    }
}

public enum EPSurface: Hashable, Sendable {
    case green
    case white
}

public enum EPButtonRole: Hashable, Sendable {
    case primary
    case secondary
    case outlined
    case destructive
}

public enum EPTextRole: Hashable, Sendable {
    case primary
    case secondary
    case accent
    case number
    case destructive
}

public enum EPActionMode: Hashable, Sendable {
    case hidden
    case direct
    case menu

    public static func of(count: Int) -> EPActionMode { count <= 0 ? .hidden : count == 1 ? .direct : .menu }
}

public enum EPFieldSize: Hashable, Sendable {
    case standard
    case auth
}

public enum EPHeaderSize: Hashable, Sendable {
    case page
    case auth
}

public struct EPControlSpec: Equatable, Sendable {
    public let fill: EPColor?
    public let foreground: EPColor
    public let border: EPColor?
}

public enum EmeraldPearl {
    public static let green = EmeraldPearlTheme.primaryGreen
    public static let sage = EmeraldPearlTheme.sageLine
    public static let mint = sage
    public static let headerMint = EmeraldPearlTheme.headerMint
    public static let tintMint = EmeraldPearlTheme.tintMint
    public static let white = EmeraldPearlTheme.pureWhite
    public static let pearl = white
    public static let ink = EmeraldPearlTheme.textInk
    public static let muted = EmeraldPearlTheme.secondaryText
    public static let readable = muted
    public static let iconPlain = EmeraldPearlTheme.iconPlain
    public static let courtSelected = EmeraldPearlTheme.courtSelected
    public static let radarWeb = EmeraldPearlTheme.radarWeb
    public static let bookGreen = EmeraldPearlTheme.bookGreen
    public static let hairline = EmeraldPearlTheme.hairline
    public static let red = EmeraldPearlTheme.badgeRed

    public static func mix(_ first: Int, percent: Int, _ second: Int) -> Int {
        let a = EPColor(first), b = EPColor(second)
        func channel(_ x: Int, _ y: Int) -> Int { Int((Double(x) * Double(percent) / 100 + Double(y) * Double(100 - percent) / 100).rounded(.toNearestOrAwayFromZero)) }
        return channel(a.red, b.red) << 16 | channel(a.green, b.green) << 8 | channel(a.blue, b.blue)
    }

    public static let line = EPColor(hairline)
    public static let syslineBorder = EPColor(EmeraldPearlTheme.syslineBorder)
    public static let syslineCard = EPColor(EmeraldPearlTheme.syslineCard)
    public static let syslinePressed = EPColor(EmeraldPearlTheme.syslinePressed)
    public static let fieldBorder = EPColor(sage)
    public static let headerFieldBorder = EPColor(green)
    public static let tabBarBorder = EPColor(hairline)
    public static let tabBarUnselected = EPColor(muted)

    public enum Geometry {
        public static let sheetTopRadius = 0.0
        public static let sheetPadding = 16.0
        public static let headerPadding = 16.0
        public static let headerMinHeight = 62.0
        public static let controlsGap = 8.0
        public static let controlsBottom = 14.0
        public static let controlRadius = 12.0
        public static let chipRadius = 10.0
        public static let buttonRadius = 12.0
        public static let segmentRadius = 12.0
        public static let segmentButtonRadius = 9.0
        public static let segmentInset = 3.0
        public static let segmentButtonHeight = 44.0
        public static let chipHeight = 34.0
        public static let sheetChipHeight = 44.0
        public static let buttonHeight = 44.0
        public static let buttonBorder = 1.5
        public static let fieldHeight = 44.0
        public static let authFieldHeight = 44.0
        public static let fieldRadius = 10.0
        public static let authRadius = 12.0
        public static let focusRing = 1.0
        public static let pageTitleSize = 28.0
        public static let authTitleSize = 34.0
        public static let hairline = 1.0
        public static let checkSize = 22.0
        public static let checkBorder = 2.0
        public static let pinnedRadius = 11.0
        public static let pinnedPadding = 9.0
        public static let modalRadius = 20.0
        public static let tabIndicatorWidth = 18.0
        public static let tabIndicatorHeight = 3.0
        public static let rowHeight = 52.0
        public static let iconSlotSize = 32.0
        public static let iconGlyphFraction = 0.625
        public static let plainIconSize = 19.0
        public static let cardRowHeight = 48.0
        public static let cardGlyphSize = 15.0
        public static let headingTracking = 0.6
        public static let firstHeadingTop = 32.0
        public static let headingTop = 20.0
        public static let headingBottom = 9.0
        public static let cardIconColumn = 21.0
        public static let cardHeadingInset = 14.0
        public static let cardRadius = 12.0
        public static let avatarColumn = 60.0
        public static let avatarColumnGap = 8.0
        public static let actionTarget = 44.0
        public static let toastRadius = 14.0
        public static let toastBottomInset = 12.0
        public static let toastMaxWidth = 330.0
        public static let toastHorizontalPadding = 16.0
        public static let toastVerticalPadding = 10.0
    }

    public static func text(_ role: EPTextRole, on surface: EPSurface) -> EPColor {
        switch (surface, role) {
        case (.green, .primary), (.green, .accent), (.green, .number): EPColor(ink)
        case (.green, .secondary): EPColor(readable)
        case (.green, .destructive), (.white, .destructive): EPColor(red)
        case (.white, .primary): EPColor(ink)
        case (.white, .secondary): EPColor(readable)
        case (.white, .accent), (.white, .number): EPColor(green)
        }
    }

    public static func button(_ role: EPButtonRole, on surface: EPSurface, enabled: Bool = true) -> EPControlSpec {
        guard enabled else { return EPControlSpec(fill: EPColor(tintMint), foreground: EPColor(readable), border: nil) }
        switch role {
        case .primary: return EPControlSpec(fill: EPColor(green), foreground: EPColor(EmeraldPearlTheme.textOnPrimary), border: nil)
        case .secondary, .outlined: return EPControlSpec(fill: EPColor(white), foreground: EPColor(green), border: EPColor(green))
        case .destructive: return EPControlSpec(fill: nil, foreground: EPColor(red), border: nil)
        }
    }

    public static func chip(selected: Bool, on surface: EPSurface) -> EPControlSpec {
        switch (surface, selected) {
        case (_, true): EPControlSpec(fill: EPColor(green), foreground: EPColor(EmeraldPearlTheme.textOnPrimary), border: nil)
        case (.green, false): EPControlSpec(fill: EPColor(white), foreground: EPColor(readable), border: nil)
        case (.white, false): EPControlSpec(fill: EPColor(tintMint), foreground: EPColor(ink), border: nil)
        }
    }

    public static func segment(selected: Bool) -> EPControlSpec {
        selected
            ? EPControlSpec(fill: EPColor(green), foreground: EPColor(EmeraldPearlTheme.textOnPrimary), border: nil)
            : EPControlSpec(fill: nil, foreground: EPColor(readable), border: nil)
    }

    public static let toast = (fill: green, foreground: white, actionBorder: white)

    public static func fieldMetrics(_ size: EPFieldSize, on surface: EPSurface) -> (height: Double, radius: Double) {
        switch size {
        case .auth: (Geometry.authFieldHeight, Geometry.authRadius)
        case .standard: (Geometry.fieldHeight, surface == .green ? Geometry.controlRadius : Geometry.fieldRadius)
        }
    }

    public static func chipHeight(on surface: EPSurface) -> Double {
        surface == .white ? Geometry.sheetChipHeight : Geometry.chipHeight
    }

    public static func placeholder(on surface: EPSurface) -> EPColor { EPColor(readable) }

    public static func fieldBoundary(on surface: EPSurface) -> EPColor {
        surface == .green ? EPColor(sage) : fieldBorder
    }

    public static func pressed(_ spec: EPControlSpec, on surface: EPSurface) -> EPControlSpec {
        let fill: EPColor?
        switch spec.fill {
        case nil: fill = EPColor(tintMint)
        case let base? where base.hex == green: fill = EPColor(mix(green, percent: 88, ink))
        case let base? where base.hex == white: fill = EPColor(tintMint)
        case let base?: fill = EPColor(mix(base.hex, percent: 88, ink))
        }
        return EPControlSpec(fill: fill, foreground: spec.foreground, border: spec.border)
    }

    public static func rowSeparator(on surface: EPSurface) -> EPColor { line }

    public static let tabBar = (background: white, foreground: green, indicator: sage, border: tabBarBorder)

    public static func linear(_ channel: Int) -> Double {
        let value = Double(channel) / 255
        return value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }

    public static func luminance(_ hex: Int) -> Double {
        let color = EPColor(hex)
        return 0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue)
    }

    public static func contrast(_ foreground: EPColor, over background: Int) -> Double {
        let first = luminance(foreground.flattened(over: background)), second = luminance(background)
        return (max(first, second) + 0.05) / (min(first, second) + 0.05)
    }
}
