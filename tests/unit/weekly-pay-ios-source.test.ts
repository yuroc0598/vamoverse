import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const session = readFileSync('ios-native/Vamoverse/SessionScreen.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/SeriesAcceptSheet.swift', 'utf8')
const once = readFileSync('ios-native/Vamoverse/AvailabilityBookScreen.swift', 'utf8')

describe('weekly pay terms (card per date)', () => {
  it('shows one row per date plus the copy under the weekly total', () => {
    expect(session).toContain('let rows = WeeklyPayCopy.payRows(players: kids, pickedIds: wPlayers, familyFirst: familyFirst, card: wChosen?.method == "card", windowHours: picked.cancelWindowHours, timeZone: zone)')
    expect(session).toMatch(/ForEach\(rows\.indices, id: \\\.self\) \{ index in\s+Text\("\\\(rows\[index\]\.left\) · \\\(rows\[index\]\.right\)"\)/)
    const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/WeeklyPayCopy.swift', 'utf8')
    expect(kit.slice(kit.indexOf('public static func payRows'))).toMatch(/date\.status == "wait" \{\s+byDate\[key\]\?\.wait = true/)
    expect(session).toContain('WeeklyPayCopy.cardCopy(windowHours:')
    expect(session).toContain('WeeklyPayCopy.venmoCopy(windowHours:')
    expect(session).toContain('.accessibilityIdentifier("series.payDate")')
    expect(session).toContain('.accessibilityIdentifier("series.payCopy")')
  })

  it('says the same in the weekly invite sheet', () => {
    expect(sheet).toContain('WeeklyPayCopy.cardCopy(windowHours:')
    expect(sheet).toContain('WeeklyPayCopy.venmoCopy(windowHours:')
  })

  it('leaves the one-time booking sheet as today', () => {
    expect(once).not.toContain('WeeklyPayCopy')
  })

  it('notes the Once pay terms under the total', () => {
    expect(session).toContain('OncePayNote.note(windowHours:')
    expect(session).toContain('.accessibilityIdentifier("book.payNote")')
  })
})
