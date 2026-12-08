import Testing
@testable import VamoKit

struct GroupLookSpecTests {
    @Test func theLightTokensAreTheSharedPalette1bRoles() {
        #expect(GroupLookSpec.pinBarFill == EmeraldPearl.tintMint && GroupLookSpec.pinBarBorder == EmeraldPearl.hairline && GroupLookSpec.pinStep == EmeraldPearl.green)
        #expect(GroupLookSpec.pinAvatarSize == 22 && GroupLookSpec.pinBarMinHeight == 44 && GroupLookSpec.pinBarHorizontalPadding == 12)
        #expect(GroupLookSpec.announcementFill == EmeraldPearl.tintMint && GroupLookSpec.announcementInk == EmeraldPearl.ink && GroupLookSpec.announcementBorder == EmeraldPearl.sage)
        #expect(GroupLookSpec.announcementBar == EmeraldPearl.green && GroupLookSpec.announcementBarWidth == 4 && GroupLookSpec.announcementBubbleCorner == 16)
        #expect(GroupLookSpec.announcementLabel == EmeraldPearl.readable && GroupLookSpec.announcementDivider == EmeraldPearl.hairline)
        #expect(GroupLookSpec.announcementLabelGap == 5 && GroupLookSpec.announcementLabelPaddingBottom == 4)
    }

    @Test func everyTextOnTheseFillsIsReadable() {
        #expect(GroupLookSpec.contrast(GroupLookSpec.pinStep, GroupLookSpec.pinBarFill) >= 4.5)
        #expect(GroupLookSpec.contrast(EmeraldPearl.ink, GroupLookSpec.pinBarFill) >= 4.5)
        #expect(GroupLookSpec.contrast(GroupLookSpec.announcementBar, GroupLookSpec.announcementFill) >= 4.5, "the leading accent bar is Deep Sage on Mint Tint (about 4.70)")
        #expect(GroupLookSpec.contrast(GroupLookSpec.announcementInk, GroupLookSpec.announcementFill) >= 4.5)
        #expect(GroupLookSpec.contrast(GroupLookSpec.announcementLabel, GroupLookSpec.announcementFill) >= 4.5)
        #expect(abs(GroupLookSpec.contrast(0x000000, 0xFFFFFF) - 21) < 0.001)
        #expect(abs(GroupLookSpec.contrast(0x777777, 0x777777) - 1) < 0.001)
    }
}
