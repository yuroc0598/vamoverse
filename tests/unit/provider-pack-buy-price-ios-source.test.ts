import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
const packs = readFileSync('ios-native/Vamoverse/PacksScreens.swift', 'utf8')

describe('coach-profile pack Buy price (#38 follow-up, 52)', () => {
  it('shows the pack price, never the fee-inclusive total, on every Buy button', () => {
    expect(provider).toContain('Button("Buy \\(VamoFormat.money(package.priceCents))")')
    expect(provider).not.toContain('package.totalCents')
    expect(packs).toContain('Button("Buy \\(VamoFormat.money(pack.priceCents))")')
    expect(packs).not.toContain('pack.totalCents')
  })
})
