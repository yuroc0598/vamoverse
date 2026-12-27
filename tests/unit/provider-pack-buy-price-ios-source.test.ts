import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
const packs = readFileSync('ios-native/Vamoverse/PacksScreens.swift', 'utf8')

describe('coach-profile pack Buy price (#38 follow-up, 52)', () => {
  it('shows a Buy button with the fee-free price on the coach profile, and the pack price on owned packs', () => {
    expect(provider).toContain('Text("Buy")')
    expect(provider).toContain('VamoFormat.money(pack.priceCents)')
    expect(provider).not.toContain('package.totalCents')
    expect(provider).not.toContain('feeLine')
    expect(packs).toContain('Button("Buy")')
    expect(packs).toContain('Text(VamoFormat.money(pack.priceCents))')
    expect(packs).not.toContain('pack.totalCents')
  })

  it('renders the visitor page as a ScrollView stack (no List), with plain card titles', () => {
    const visitor = provider.slice(provider.indexOf('private struct ProviderContent: View'))
    expect(visitor).not.toContain('List {')
    expect(visitor).not.toContain('listRowSeparator')
    expect(visitor).not.toContain('listRowInsets')
    expect(visitor).not.toContain('SageHeader(')
    expect(visitor).toContain('ScrollView {')
    expect(visitor).toContain('cardTitle("What \\(first) offers")')
    expect(visitor).toContain('cardTitle("Where \\(first) teaches")')
    expect(visitor).toContain('cardTitle("Credentials")')
    expect(provider).toContain('Array(certifications.enumerated())')
    expect(visitor).not.toContain('Rectangle().fill(EP.hairline)')
  })
})
