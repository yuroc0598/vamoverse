import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const screen = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
describe('session cancel dialog states its scope (#8/#27)', () => {
  it('carries a scope line with date, audience and current scope', () => {
    expect(screen).toContain('private var cancelScopeLine: String {')
    expect(screen).toContain('"\\(cancelDayLabel) at \\(cancelTimeLabel) · \\(who). \\(scope)"')
    expect(screen).toContain('} message: {')
    expect(screen).toContain('Text(cancelScopeLine)')
  })
})
