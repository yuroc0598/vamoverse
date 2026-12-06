import Testing
@testable import VamoKit

struct CalendarAgendaPaletteTests {
    private typealias S = CalendarPaletteSpec

    @Test func theFourWhoseColorsAreTheFrozenTeachMineAndTwoChildPairs() {
        #expect(S.agendaFills == [0xDCEFE3, 0xDBE8FB, 0xEFE1FB, 0xFDECC8] && S.agendaInks == [0x14532D, 0x1E3A8A, 0x581C87, 0x7C2D12])
        #expect(S.agendaChipBorder == 0xD5D5D9 && S.agendaChipBorder == S.findChipBorder && S.agendaChipBorder != S.findIdleBorder)
        #expect(S.agendaClash == 0xB91C1C && S.agendaNotPaidFill == 0xFEE2E2)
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
