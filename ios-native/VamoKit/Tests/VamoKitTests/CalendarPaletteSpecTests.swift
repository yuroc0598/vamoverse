import Foundation
import Testing
@testable import VamoKit

struct CalendarPaletteSpecTests {
    private typealias S = CalendarPaletteSpec

    @Test func theValuesAreTheSharedPalette1bRoles() {
        #expect(S.ink == EmeraldPearl.ink && S.muted == EmeraldPearl.readable && S.line == EmeraldPearl.hairline && S.quiet == EmeraldPearl.white && S.paper == EmeraldPearl.white && S.surface == EmeraldPearl.white && S.tint == EmeraldPearl.tintMint && S.accent == EmeraldPearl.green)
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
        #expect(S.contrast(S.ink, S.surface) > 15 && S.contrast(S.accent, S.surface) >= 5.2)
    }

    @Test func theNativeAccentIsTheSageLineColorWhichFailsAATextContrastOnWhiteWhichIsWhyTextUsesDeepSage() {
        #expect(S.contrast(S.nativeAccent, S.surface) < 4.5)
        #expect(S.contrast(S.nativeAccent, S.surface) >= 3.0)
        #expect(S.contrast(S.accent, S.surface) > S.contrast(S.nativeAccent, S.surface) + 2)
        #expect(S.contrast(S.surface, S.nativeAccent) < 4.5)
    }

    @Test func theDividerIsAQuietHairlineAndNotATextColorAndTheCanvasIsWhite() {
        #expect(S.contrast(S.line, S.surface) < 1.5)
        #expect(S.quiet == S.surface && S.paper == S.surface && S.tint != S.surface)
        #expect(S.luminance(S.surface) > S.luminance(S.tint) && S.luminance(S.tint) > S.luminance(S.line))
    }
}
