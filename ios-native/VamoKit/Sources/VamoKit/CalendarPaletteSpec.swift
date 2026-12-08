import Foundation

public enum CalendarPaletteSpec {
    public static let ink = EmeraldPearl.ink
    public static let muted = EmeraldPearl.readable
    public static let line = EmeraldPearl.hairline
    public static let quiet = EmeraldPearl.tintMint
    public static let paper = EmeraldPearl.white
    public static let surface = EmeraldPearl.white
    public static let tint = EmeraldPearl.tintMint
    public static let accent = EmeraldPearl.green
    public static let nativeAccent = EmeraldPearl.sage
    public static let unread = EmeraldPearl.red
    public static let fieldBorder = EmeraldPearl.hairline
    public static let composerIdleBorder = EmeraldPearl.sage
    public static let composerPlaceholder = 0x5A6B62
    public static let findFieldBorder = EmeraldPearl.hairline
    public static let findIdleBorder = EmeraldPearl.sage
    public static let findChipBorder = EmeraldPearl.hairline
    public static let findKidsTagFill = EmeraldPearl.tintMint
    public static let findKidsTagInk = EmeraldPearl.green
    public static let qrBorder = EmeraldPearl.hairline
    public static let agendaFills = [EmeraldPearl.tintMint, EmeraldPearl.tintMint, EmeraldPearl.tintMint, EmeraldPearl.tintMint]
    public static let agendaInks = [EmeraldPearl.green, EmeraldPearl.ink, EmeraldPearl.ink, EmeraldPearl.readable]
    public static let agendaClash = EmeraldPearl.red
    public static let agendaNotPaidFill = EmeraldPearl.tintMint
    public static let agendaChipBorder = EmeraldPearl.hairline

    private static func linear(_ channel: Double) -> Double {
        let value = channel / 255
        return value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }

    public static func luminance(_ hex: Int) -> Double {
        let red = linear(Double((hex >> 16) & 0xFF)), green = linear(Double((hex >> 8) & 0xFF)), blue = linear(Double(hex & 0xFF))
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }

    public static func contrast(_ a: Int, _ b: Int) -> Double {
        let first = luminance(a), second = luminance(b)
        return (max(first, second) + 0.05) / (min(first, second) + 0.05)
    }
}
