import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const pack = readFileSync('ios-native/VamoKit/Sources/VamoKit/PackPay.swift', 'utf8')

describe('shared reported payment leaves its line out (#64)', () => {
  it('omits the one-child line when the sent note already reports the shared total', () => {
    expect(pack).toContain('if reported, balanceCents == 0, cents != order.totalCents { return nil }')
    expect(readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')).toContain('balanceCents: balance, reported: claimLabel != nil)')
  })
  it('keeps the open bill, the partial payment and the single child', () => {
    expect(pack).toContain('guard let payFor, cents > 0 else { return "\\(order.playersText) · \\(order.totalText)" }')
    expect(pack).toContain('return "\\(payFor.playersText) · \\(VamoFormat.money(cents))"')
  })
})
