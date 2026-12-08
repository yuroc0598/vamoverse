import Foundation

public enum CalendarPaletteSpec {
    public static let ink = 0x19191B
    public static let muted = 0x565960
    public static let line = 0xE3E3E6
    public static let quiet = 0xF4F4F5
    public static let paper = 0xFAFAFA
    public static let surface = 0xFFFFFF
    public static let tint = 0xFFF2E9
    public static let accent = 0x9A3412
    public static let nativeAccent = 0xD95D39
    public static let unread = 0xD52836
    public static let fieldBorder = 0xD4D4D8
    public static let composerIdleBorder = 0x8F8F96
    public static let composerPlaceholder = 0x5A6B62
    public static let findFieldBorder = 0xD5D5D9
    public static let findIdleBorder = 0x8F8F96
    public static let findChipBorder = 0xD5D5D9
    public static let findKidsTagFill = 0xEFE1FB
    public static let findKidsTagInk = 0x581C87
    public static let qrBorder = 0xEADBD4
    public static let agendaFills = [0xDCEFE3, 0xDBE8FB, 0xEFE1FB, 0xFDECC8]
    public static let agendaInks = [0x14532D, 0x1E3A8A, 0x581C87, 0x7C2D12]
    public static let agendaClash = 0xB91C1C
    public static let agendaNotPaidFill = 0xFEE2E2
    public static let agendaChipBorder = 0xD5D5D9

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
