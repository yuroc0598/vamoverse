import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const ledger = readFileSync('ios-native/Vamoverse/MoneyRowActions.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/CalendarAgenda.swift', 'utf8')

describe('Pre-ship pair (rc77c)', () => {
  it('renders the pending-pack coach buttons (exact server keys)', () => {
    expect(ledger).toContain('case "gotIt": return "Got it"')
    expect(ledger).toContain('case "notReceived": return "Not received"')
  })

  it('extends the List display window with every Show-later tap', () => {
    expect(kit).toContain('public static func agenda(_ items: [CalendarListItem], today: String, extraDays: Int = 0, through: String? = nil, earlierDays: Int = 0)')
    expect(kit).toContain('let end = through ?? CivilDate.add(today, days: days - 1 + extraDays)')
    expect(kit).toContain('for offset in 0...horizon')
    expect(views).toContain('CalendarAgenda.agenda(visible, today: scope.today, extraDays: extraDays, through: through, earlierDays: earlierDays)')
    expect(views).toContain('onShowLater: { extraDays += CalendarAgenda.laterSpan; loadingMore = true }, extraDays: extraDays, through: snapshot.through')
  })
})
