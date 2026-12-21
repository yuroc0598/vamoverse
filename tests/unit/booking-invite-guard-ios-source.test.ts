import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const screen = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
describe('pending invite guards change/move cards (#68)', () => {
  it('change answer card retires while invited', () => {
    expect(screen).toContain('if change.isPending && booking.isOpen && status != "invited" {')
  })
  it('move ask card stays hidden while invited', () => {
    expect(screen).toContain('if status != "invited", let ask = detail.moveAsk {')
  })
})
