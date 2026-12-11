import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: 267 — the invited-offer sheet shows Card fee + Total like the dues sheet.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('offer sheet Total line (267)', () => {
  it('shows fee + Total on the invite pay card and the single-option row', () => {
    const screen = app('BookingScreen.swift')
    expect(screen).toContain('Text("Card fee \\(VamoFormat.money(chosen.processingFeeCents))")')
    expect(screen).toContain('Text("Total \\(VamoFormat.money(chosen.totalCents))")')
    expect(screen).toContain('Text("Total \\(VamoFormat.money(only.totalCents))")')
    expect(screen).toContain('.accessibilityIdentifier("booking.offer.total")')
  })
})
