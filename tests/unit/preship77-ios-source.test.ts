import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const ledger = readFileSync('ios-native/Vamoverse/MoneyRowActions.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/CalendarAgenda.swift', 'utf8')

describe('Pre-ship pair (rc77c)', () => {
  it('renders the pending-pack coach buttons (exact server keys)', () => {
    expect(ledger).toContain('("gotIt", "packages.markPaid"): "Got it"')
    expect(ledger).toContain('("notReceived", "packages.markNotReceived"): "Not received"')
  })

  it('extends the List display window with every Show-later tap', () => {
    expect(kit).toContain('public static func agenda(_ items: [CalendarListItem], today: String, extraDays: Int = 0)')
    expect(kit).toContain('for offset in 0..<(days + extraDays)')
    expect(kit).toContain('days: days - 1 + extraDays')
    expect(views).toContain('CalendarAgenda.agenda(visible, today: scope.today, extraDays: extraDays)')
    expect(views).toContain('onShowLater: { extraDays += CalendarAgenda.laterSpan; loadingMore = true }, extraDays: extraDays')
  })
})
