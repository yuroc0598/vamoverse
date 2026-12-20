import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
const packs = readFileSync('ios-native/Vamoverse/PacksScreens.swift', 'utf8')

describe('coach-profile pack Buy price (#38 follow-up, 52)', () => {
  it('shows a plain Buy button with no price or fee on the coach profile, and the pack price on owned packs', () => {
    expect(provider).toContain('Button("Buy")')
    expect(provider).not.toContain('package.totalCents')
    expect(provider).not.toContain('feeLine')
    expect(packs).toContain('Button("Buy \\(VamoFormat.money(pack.priceCents))")')
    expect(packs).not.toContain('pack.totalCents')
  })

  it('renders the visitor page as a ScrollView stack (no List), with every Divider inside a VStack and caps labels', () => {
    const visitor = provider.slice(provider.indexOf('private func visitor('))
    expect(visitor).not.toContain('List {')
    expect(visitor).not.toContain('listRowSeparator')
    expect(visitor).not.toContain('listRowInsets')
    expect(visitor).not.toContain('SageHeader(')
    expect(visitor).toContain('ScrollView {')
    expect(visitor).toContain('.padding(17)')
    expect(visitor).toContain('visitorLabel("What I offer", icon: "sportscourt")')
    expect(visitor).toContain('visitorLabel("Where \\(first) teaches", icon: "mappin.and.ellipse")')
    expect(visitor).toContain('visitorLabel("Credentials", icon: "medal")')
    expect(provider).toContain('Array(certifications.enumerated())')
    expect(provider.match(/if index > 0 \{ Divider\(\) \}/g)).toHaveLength(1)
    expect(visitor).not.toContain('Rectangle().fill(EP.hairline)')
  })
})
