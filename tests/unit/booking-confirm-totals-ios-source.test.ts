import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')

describe('#13 confirm-all series totals render from authoritative entries', () => {
  it('both picker branches gate on the selected-method series entry', () => {
    expect(screen).toContain('all.series?.first(where: { $0.method == chosen.method })')
    expect(screen).toContain('all.series?.first(where: { $0.method == only.method })')
    expect(screen).toContain('Total for \\(all.count) lessons:')
  })
  it('no single-quote fee or total renders on the no-entry path', () => {
    expect(screen).not.toContain('else if chosen.method')
    expect(screen.split('PayText.fee(only.processingFeeCents)').length - 1).toBe(1)
  })
  it('ConfirmAll decodes the per-method series shape', () => {
    expect(models).toContain('public let series: [Series]?')
    expect(models).toContain('public let totalCents: Int')
    expect(models).toContain('public let even: Bool')
  })
})
