import Testing
@testable import VamoKit

struct CalendarAgendaPaletteTests {
    private typealias S = CalendarPaletteSpec

    @Test func theFourWhoseColorsAreTheSharedPalette1bRoles() {
        #expect(S.agendaFills == [EmeraldPearl.tintMint, EmeraldPearl.tintMint, EmeraldPearl.tintMint, EmeraldPearl.tintMint] && S.agendaInks == [EmeraldPearl.green, EmeraldPearl.ink, EmeraldPearl.ink, EmeraldPearl.readable])
        #expect(S.agendaChipBorder == EmeraldPearl.hairline && S.agendaChipBorder == S.findChipBorder && S.agendaChipBorder != S.findIdleBorder)
        #expect(S.agendaClash == EmeraldPearl.red && S.agendaNotPaidFill == EmeraldPearl.tintMint)
    }

    @Test func everyTextPairingOnARowMeetsAATextContrast() {
        for (fill, ink) in zip(S.agendaFills, S.agendaInks) {
            #expect(S.contrast(ink, fill) >= 4.5, "title \(ink) on \(fill)")
            #expect(S.contrast(S.muted, fill) >= 4.5, "sub line on \(fill)")
            #expect(S.contrast(S.agendaClash, fill) >= 4.5, "clash on \(fill)")
        }
        #expect(S.contrast(S.agendaClash, S.surface) >= 4.5 && S.contrast(S.muted, S.surface) >= 4.5 && S.contrast(S.ink, S.surface) >= 4.5)
        #expect(S.contrast(S.agendaClash, S.agendaNotPaidFill) >= 4.5)
        #expect(S.contrast(S.accent, S.tint) >= 4.5)
    }

    @Test func theWebGraySubTextWouldFailOnTheTintedFillsWhichIsWhyNativeUsesTheMutedToken() {
        for fill in S.agendaFills { #expect(S.contrast(0x6B7280, fill) < 4.5, "web gray on \(fill)") }
    }

    @Test func theMonthDotsAreVisibleAgainstTheCellBackgroundAsNonTextMarks() {
        for ink in S.agendaInks {
            #expect(S.contrast(ink, S.surface) >= 3, "dot \(ink) on white")
            #expect(S.contrast(ink, S.tint) >= 3, "dot \(ink) on today")
        }
    }
}
