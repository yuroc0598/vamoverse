import Foundation

public enum GroupLookSpec {
    public static let pinBarFill = 0xFFF8F1
    public static let pinBarBorder = 0xEEEEEE
    public static let pinStep = 0x9A3412
    public static let pinAvatarSize = 22.0
    public static let pinBarMinHeight = 44.0
    public static let pinBarHorizontalPadding = 12.0
    public static let announcementFill = 0xFFF3DF
    public static let announcementInk = 0x422006
    public static let announcementBorder = 0xE2B579
    public static let announcementBar = 0xA65013
    public static let announcementBarWidth = 4.0
    public static let announcementLabel = 0x713F12
    public static let announcementDivider = 0xEBCFA7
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
