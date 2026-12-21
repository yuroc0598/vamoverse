import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const sheet = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')
describe('move sheet sends the displayed day (#26)', () => {
  it('defaults the day to the session date, sent directly in both scopes', () => {
    expect(sheet).toContain('_day = State(initialValue: session.startsAt)')
    expect(sheet).toContain('Zoned.strings(day, timeZone: session.timezone)')
  })
  it('carries no day-tracking machinery', () => {
    expect(sheet).not.toContain('addingTimeInterval(86400)')
    expect(sheet).not.toContain('dayTouched')
    expect(sheet).not.toContain('effectiveDay')
  })
})
