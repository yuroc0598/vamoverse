import Foundation
import Testing
@testable import VamoKit

struct CalendarPaletteSpecTests {
    private typealias S = CalendarPaletteSpec

    @Test func theValuesAreExactlyTheFrozenR4AfterLookTokens() {
        #expect(S.ink == 0x19191B && S.muted == 0x565960 && S.line == 0xE3E3E6 && S.quiet == 0xF4F4F5 && S.paper == 0xFAFAFA && S.surface == 0xFFFFFF && S.tint == 0xFFF2E9 && S.accent == 0x9A3412)
    }

    @Test func theContrastMathMatchesKnownWebAimReferenceValues() {
        #expect(abs(S.contrast(0x000000, 0xFFFFFF) - 21.0) < 0.01)
        #expect(abs(S.contrast(0xFFFFFF, 0xFFFFFF) - 1.0) < 0.0001)
        #expect(abs(S.contrast(0x777777, 0xFFFFFF) - 4.48) < 0.02)
        #expect(S.contrast(0x1F2328, 0xFFFFFF) == S.contrast(0xFFFFFF, 0x1F2328))
    }

    @Test func everyTextPairingUsedByTheCalendarListMeetsAATextContrastInLight() {
        let pairs: [(String, Int, Int)] = [
            ("ink on surface", S.ink, S.surface), ("ink on quiet", S.ink, S.quiet), ("ink on tint", S.ink, S.tint),
            ("muted on surface", S.muted, S.surface), ("muted on quiet", S.muted, S.quiet), ("muted on tint", S.muted, S.tint),
            ("accent on surface", S.accent, S.surface), ("accent on quiet", S.accent, S.quiet), ("accent on tint", S.accent, S.tint),
            ("white on accent", S.surface, S.accent),
        ]
        for (name, foreground, background) in pairs { #expect(S.contrast(foreground, background) >= 4.5, "\(name) \(S.contrast(foreground, background))") }
        #expect(S.contrast(S.ink, S.surface) > 15 && S.contrast(S.accent, S.surface) > 7)
    }

    @Test func theNativeAccentFailsAATextContrastOnWhiteWhichIsWhyTheCalendarListsUseTheR4Accent() {
        #expect(S.contrast(S.nativeAccent, S.surface) < 4.5)
        #expect(S.contrast(S.nativeAccent, S.surface) > 3.5)
        #expect(S.contrast(S.accent, S.surface) > S.contrast(S.nativeAccent, S.surface) + 3)
        #expect(S.contrast(S.surface, S.nativeAccent) < 4.5)
    }

    @Test func theDividerIsAQuietHairlineAndNotATextColor() {
        #expect(S.contrast(S.line, S.surface) < 1.5 && S.contrast(S.quiet, S.surface) < 1.2)
        #expect(S.luminance(S.surface) > S.luminance(S.quiet) && S.luminance(S.quiet) > S.luminance(S.line))
    }
}
