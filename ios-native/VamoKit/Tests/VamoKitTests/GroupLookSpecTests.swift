import Testing
@testable import VamoKit

struct GroupLookSpecTests {
    @Test func theFrozenLightAfterTokensAreExact() {
        #expect(GroupLookSpec.pinBarFill == 0xFFF8F1 && GroupLookSpec.pinBarBorder == 0xEEEEEE && GroupLookSpec.pinStep == 0x9A3412)
        #expect(GroupLookSpec.pinAvatarSize == 22 && GroupLookSpec.pinBarMinHeight == 44 && GroupLookSpec.pinBarHorizontalPadding == 12)
        #expect(GroupLookSpec.announcementFill == 0xFFF3DF && GroupLookSpec.announcementInk == 0x422006 && GroupLookSpec.announcementBorder == 0xE2B579)
        #expect(GroupLookSpec.announcementBar == 0xA65013 && GroupLookSpec.announcementBarWidth == 4 && GroupLookSpec.announcementBubbleCorner == 16)
        #expect(GroupLookSpec.announcementLabel == 0x713F12 && GroupLookSpec.announcementDivider == 0xEBCFA7)
        #expect(GroupLookSpec.announcementLabelGap == 5 && GroupLookSpec.announcementLabelPaddingBottom == 4)
    }

    @Test func everyTextOnTheseFillsIsReadable() {
        #expect(GroupLookSpec.contrast(GroupLookSpec.pinStep, GroupLookSpec.pinBarFill) >= 4.5)
        #expect(GroupLookSpec.contrast(0x19191B, GroupLookSpec.pinBarFill) >= 4.5)
        #expect(GroupLookSpec.contrast(GroupLookSpec.announcementInk, GroupLookSpec.announcementFill) >= 4.5)
        #expect(GroupLookSpec.contrast(GroupLookSpec.announcementLabel, GroupLookSpec.announcementFill) >= 4.5)
        #expect(abs(GroupLookSpec.contrast(0x000000, 0xFFFFFF) - 21) < 0.001)
        #expect(abs(GroupLookSpec.contrast(0x777777, 0x777777) - 1) < 0.001)
    }
}
