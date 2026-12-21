import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const screen = readFileSync('ios-native/Vamoverse/SessionsScreen.swift', 'utf8')
describe('player Sessions rows mark invited bookings (#84/#57)', () => {
  it('shows a Pending marker beside invited rows', () => {
    expect(screen).toContain('if item.booking.status == "invited" {')
    expect(screen).toContain('Text("Pending").font(.footnote.weight(.bold)).foregroundStyle(EP.readable)')
  })
})
