import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const sheet = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')
describe('move sheet sends the displayed day (#26)', () => {
  it('defaults the day to the session date, sent directly in both scopes', () => {
    expect(sheet).toContain('var start = initialDate?.new.startsAt ?? startsAt')
    expect(sheet).toContain('_newStart = State(initialValue: start)')
    expect(sheet).toContain('date: want.day != have.day ? want.day : nil')
  })
  it('carries no day-tracking machinery', () => {
    expect(sheet).not.toContain('addingTimeInterval(86400)')
    expect(sheet).not.toContain('dayTouched')
    expect(sheet).not.toContain('effectiveDay')
  })
})
