import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const screen = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
describe('invited move ask renders once as plain text (#68)', () => {
  it('shows moveAsk.text noninteractively while invited', () => {
    expect(screen).toContain('if status == "invited", let askText = detail.moveAsk?.text {')
    expect(screen).toContain('.accessibilityIdentifier("booking.moveAskNote")')
  })
})
