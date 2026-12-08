import Foundation

public enum GroupLookSpec {
    public static let pinBarFill = EmeraldPearl.tintMint
    public static let pinBarBorder = EmeraldPearl.hairline
    public static let pinStep = EmeraldPearl.green
    public static let pinAvatarSize = 22.0
    public static let pinBarMinHeight = 44.0
    public static let pinBarHorizontalPadding = 12.0
    public static let announcementFill = EmeraldPearl.tintMint
    public static let announcementInk = EmeraldPearl.ink
    public static let announcementBorder = EmeraldPearl.sage
    public static let announcementBar = EmeraldPearl.green
    public static let announcementBarWidth = 4.0
    public static let announcementLabel = EmeraldPearl.readable
    public static let announcementDivider = EmeraldPearl.hairline
    public static let announcementLabelGap = 5.0
    public static let announcementLabelPaddingBottom = 4.0
    public static let announcementBubbleCorner = 16.0

    public static func contrast(_ foreground: Int, _ background: Int) -> Double {
        func luminance(_ hex: Int) -> Double {
            func channel(_ value: Int) -> Double {
                let c = Double(value) / 255
                return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * channel((hex >> 16) & 0xFF) + 0.7152 * channel((hex >> 8) & 0xFF) + 0.0722 * channel(hex & 0xFF)
        }
        let a = luminance(foreground), b = luminance(background)
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }
}
