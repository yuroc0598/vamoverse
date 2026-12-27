import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/CalendarAgenda.swift', 'utf8')

describe('Show-later renders through the fetched range (78-4)', () => {
  it('carries the fetch end on the snapshot, atomically with its items', () => {
    expect(views).toContain('let through: String')
    expect(views).toContain('through: input.to, result: result')
  })

  it('renders sections through the snapshot end, not tap-count state', () => {
    expect(views).toContain('var through: String? = nil')
    expect(views).toContain('extraDays: extraDays, through: snapshot.through')
    expect(views).toContain('CalendarAgenda.agenda(visible, today: scope.today, extraDays: extraDays, through: through, earlierDays: earlierDays)')
  })

  it('windows agenda() on through with a 366-day safety cap', () => {
    expect(kit).toContain('extraDays: Int = 0, through: String? = nil')
    expect(kit).toContain('let end = through ?? CivilDate.add(today, days: days - 1 + extraDays)')
    expect(kit).toContain('), rangeDays)')
    expect(kit).toContain('for offset in 0...horizon')
  })

  it('keeps the default window identical when through is absent', () => {
    expect(kit).toContain('days: days - 1 + extraDays')
  })

  it('gates the row on the snapshot end, not tap count', () => {
    expect(views).toContain('showLater: CalendarAgenda.canShowLater(through: snapshot.through, today: scope.today)')
    expect(kit).toContain('public static func canShowLater(through: String, today: String) -> Bool')
    expect(kit).toContain('CivilDate.add(today, days: rangeDays - 1)')
    expect(kit).not.toContain('canShowLater(extraDays')
  })
})
