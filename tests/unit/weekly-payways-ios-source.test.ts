import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const session = readFileSync('ios-native/Vamoverse/SessionScreen.swift', 'utf8')

describe('weekly pay ways from the picked date page', () => {
  it('reads the ways from the loaded date page, not the series list', () => {
    expect(session).toContain('SeriesBooking.weeklyPayOptions(pickedPage: pickedPage)')
    expect(session).not.toContain('picked.payOptions ?? []')
  })

  it('keeps Book off until the page is there', () => {
    expect(session).toContain('SeriesBooking.weeklyBookDisabled(pending: wPending, pageLoaded: pickedPage != nil')
  })

  it('presets the suggested way on load without overriding a pick', () => {
    expect(session).toContain('applyWeeklySuggested()')
    expect(session).toContain('if wMethod == nil { wMethod = SeriesBooking.weeklySuggestedMethod(pickedPage: pickedPage) }')
  })
})
