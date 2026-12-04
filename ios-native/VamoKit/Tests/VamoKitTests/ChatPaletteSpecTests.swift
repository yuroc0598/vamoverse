import Foundation
import Testing
@testable import VamoKit

struct ChatPaletteSpecTests {
    private typealias S = CalendarPaletteSpec

    @Test func theChatTokensAreExactlyTheFrozenR4ValuesAndTheComposerExceptionIsASeparateToken() {
        #expect(S.unread == 0xD52836 && S.fieldBorder == 0xD4D4D8)
        #expect(S.composerIdleBorder == 0x8F8F96 && S.composerIdleBorder != S.fieldBorder)
    }

    @Test func theComposerIdleOutlineMeetsTheNonTextBoundaryContrastAgainstTheActualFillAndTheBar() {
        #expect(S.contrast(S.composerIdleBorder, S.paper) >= 3.0)
        #expect(S.contrast(S.composerIdleBorder, S.surface) >= 3.0)
        #expect(S.contrast(S.fieldBorder, S.paper) < 3.0 && S.contrast(S.fieldBorder, S.surface) < 3.0)
    }

    @Test func theComposerFocusedOutlineIsTheAccentAndFarAboveTheBoundaryMinimum() {
        #expect(S.contrast(S.accent, S.paper) >= 7 && S.contrast(S.accent, S.surface) >= 7)
        #expect(S.contrast(S.accent, S.paper) > S.contrast(S.composerIdleBorder, S.paper))
    }

    @Test func theUnreadBadgeCarriesWhiteTextAtAATextContrastAndIsNotTheAccent() {
        #expect(S.contrast(S.surface, S.unread) >= 4.5)
        #expect(S.unread != S.accent && S.contrast(S.unread, S.surface) >= 4.5)
    }

    @Test func bubbleTextPairingsMeetAATextContrast() {
        #expect(S.contrast(S.ink, S.surface) >= 4.5)
        #expect(S.contrast(S.surface, S.accent) >= 4.5)
        #expect(S.contrast(S.muted, S.quiet) >= 4.5 && S.contrast(S.muted, S.surface) >= 4.5)
    }

    @Test func theBubbleHairlineAndFieldBorderAreQuietEdgesNotTextColors() {
        #expect(S.contrast(S.line, S.surface) < 1.5)
        #expect(S.luminance(S.paper) > S.luminance(S.fieldBorder))
    }
}
