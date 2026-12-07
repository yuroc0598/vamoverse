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
    public static let green = EmeraldPearlTheme.emeraldGreen
    public static let deep = EmeraldPearlTheme.deepEmerald
    public static let mint = EmeraldPearlTheme.jadeMint
    public static let lime = EmeraldPearlTheme.freshLime
    public static let white = EmeraldPearlTheme.pureWhite
    public static let pearl = EmeraldPearlTheme.pearlWhite
    public static let ink = EmeraldPearlTheme.textOnWhite
    public static let muted = EmeraldPearlTheme.secondaryTextOnWhite
    public static let red = 0xA7202D

    public static func mix(_ first: Int, percent: Int, _ second: Int) -> Int {
        let a = EPColor(first), b = EPColor(second)
        func channel(_ x: Int, _ y: Int) -> Int { Int((Double(x) * Double(percent) / 100 + Double(y) * Double(100 - percent) / 100).rounded(.toNearestOrAwayFromZero)) }
        return channel(a.red, b.red) << 16 | channel(a.green, b.green) << 8 | channel(a.blue, b.blue)
    }

    public static let readable = mix(muted, percent: 64, ink)
    public static let heroEnd = mix(green, percent: 94, mint)
    public static let softWhiteOnGreen = mix(white, percent: 83, green)
    public static let line = EPColor(mint, alpha: 0.30)
    public static let quiet = EPColor(white, alpha: 0.75)
    public static let greenFill = EPColor(white, alpha: 0.14)
    public static let greenControlBorder = EPColor(white, alpha: 0.60)
    public static let greenOutline = greenControlBorder
    public static let greenFieldBorder = greenControlBorder
    public static let fieldBorder = EPColor(mint)
    public static let greenSegmentBorder = EPColor(white, alpha: 0.42)
    public static let tabBarBorder = EPColor(white, alpha: 0.20)
    public static let tabBarUnselected = EPColor(white, alpha: 0.70)
    public static let searchFill = EPColor(0x124B3D, alpha: 0.30)
    public static let greenSearchBorder = greenControlBorder

    public struct HeroStop: Equatable, Sendable {
        public let location: Double
        public let hex: Int
    }

    public static let heroStops = [HeroStop(location: 0, hex: deep), HeroStop(location: 0.58, hex: green), HeroStop(location: 1, hex: heroEnd)]
    public static let heroAngleDegrees = 110.0

    public enum Geometry {
        public static let sheetTopRadius = 20.0
        public static let sheetPadding = 16.0
        public static let headerPadding = 16.0
        public static let headerMinHeight = 62.0
        public static let controlsGap = 8.0
        public static let controlsBottom = 14.0
        public static let controlRadius = 12.0
        public static let chipRadius = 10.0
        public static let buttonRadius = 10.0
        public static let segmentRadius = 13.0
        public static let segmentButtonRadius = 9.0
        public static let segmentInset = 3.0
        public static let segmentButtonHeight = 39.0
        public static let chipHeight = 34.0
        public static let sheetChipHeight = 44.0
        public static let buttonHeight = 44.0
        public static let fieldHeight = 44.0
        public static let authFieldHeight = 52.0
        public static let fieldRadius = 10.0
        public static let focusRing = 2.0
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
    }

    public static func text(_ role: EPTextRole, on surface: EPSurface) -> EPColor {
        switch (surface, role) {
        case (.green, .primary), (.green, .accent), (.green, .destructive): EPColor(white)
        case (.green, .secondary): EPColor(softWhiteOnGreen)
        case (.green, .number): EPColor(lime)
        case (.white, .primary): EPColor(ink)
        case (.white, .secondary): EPColor(readable)
        case (.white, .accent), (.white, .number): EPColor(green)
        case (.white, .destructive): EPColor(red)
        }
    }

    public static func button(_ role: EPButtonRole, on surface: EPSurface, enabled: Bool = true) -> EPControlSpec {
        switch surface {
        case .green:
            guard enabled else { return EPControlSpec(fill: greenFill, foreground: EPColor(softWhiteOnGreen), border: nil) }
            switch role {
            case .primary: return EPControlSpec(fill: EPColor(white), foreground: EPColor(green), border: EPColor(white))
            case .secondary, .outlined: return EPControlSpec(fill: nil, foreground: EPColor(white), border: greenOutline)
            case .destructive: return EPControlSpec(fill: greenFill, foreground: EPColor(white), border: nil)
            }
        case .white:
            guard enabled else { return EPControlSpec(fill: EPColor(pearl), foreground: EPColor(readable), border: nil) }
            switch role {
            case .primary: return EPControlSpec(fill: EPColor(green), foreground: EPColor(white), border: nil)
            case .secondary: return EPControlSpec(fill: EPColor(pearl), foreground: EPColor(ink), border: nil)
            case .outlined: return EPControlSpec(fill: EPColor(pearl), foreground: EPColor(ink), border: fieldBorder)
            case .destructive: return EPControlSpec(fill: nil, foreground: EPColor(red), border: nil)
            }
        }
    }

    public static func chip(selected: Bool, on surface: EPSurface) -> EPControlSpec {
        switch (surface, selected) {
        case (.green, true): EPControlSpec(fill: EPColor(white), foreground: EPColor(green), border: nil)
        case (.green, false): EPControlSpec(fill: greenFill, foreground: EPColor(white), border: nil)
        case (.white, true): EPControlSpec(fill: EPColor(green), foreground: EPColor(white), border: nil)
        case (.white, false): EPControlSpec(fill: EPColor(pearl), foreground: EPColor(ink), border: nil)
        }
    }

    public static func fieldMetrics(_ size: EPFieldSize, on surface: EPSurface) -> (height: Double, radius: Double) {
        switch size {
        case .auth: (Geometry.authFieldHeight, Geometry.controlRadius)
        case .standard: (Geometry.fieldHeight, surface == .green ? Geometry.controlRadius : Geometry.fieldRadius)
        }
    }

    public static func chipHeight(on surface: EPSurface) -> Double {
        surface == .white ? Geometry.sheetChipHeight : Geometry.chipHeight
    }

    public static func placeholder(on surface: EPSurface) -> EPColor {
        surface == .green ? EPColor(softWhiteOnGreen) : EPColor(readable)
    }

    public static func fieldBoundary(on surface: EPSurface) -> EPColor {
        surface == .green ? greenControlBorder : fieldBorder
    }

    public static func pressed(_ spec: EPControlSpec, on surface: EPSurface) -> EPControlSpec {
        let fill: EPColor?
        switch (surface, spec.fill) {
        case (.green, nil): fill = EPColor(deep, alpha: 0.35)
        case (.green, let base?) where base.alpha < 1: fill = EPColor(deep, alpha: 0.35)
        case (.green, _): fill = EPColor(pearl)
        case (.white, nil): fill = EPColor(pearl)
        case (.white, let base?) where base.hex == pearl && spec.border != nil: fill = EPColor(white)
        case (.white, let base?): fill = EPColor(mix(base.hex, percent: 88, base.hex == green ? deep : ink))
        }
        return EPControlSpec(fill: fill, foreground: spec.foreground, border: spec.border)
    }

    public static func rowSeparator(on surface: EPSurface) -> EPColor {
        surface == .white ? line : EPColor(white, alpha: 0.28)
    }

    public static let tabBar = (background: deep, foreground: white, indicator: lime, border: tabBarBorder)

    public static func greenBackdropStops() -> [Int] { heroStops.map(\.hex) }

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
