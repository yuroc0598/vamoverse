import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const money = readFileSync('ios-native/Vamoverse/MoneyScreen.swift', 'utf8')
const paid = readFileSync('ios-native/Vamoverse/GettingPaidScreen.swift', 'utf8')

describe('Money 43/44 header leads after the back circle', () => {
  it('renders Money through EPPageScreen/EPPageHeader with no centered system title', () => {
    expect(money).toContain('EPPageScreen(title: nil, header: {')
    expect(money).toContain('EPPageHeader(title: Labels.shared.moneyPage("title", fallback: "Money"), back: { navigator.pop() })')
    expect(money).not.toContain('.navigationTitle(')
  })

  it('renders Getting paid through EPPageScreen/EPPageHeader with no centered system title', () => {
    expect(paid).toContain('EPPageScreen(title: nil, header: {')
    expect(paid).toContain('EPPageHeader(title: Labels.shared.payHow("title"), back: { navigator.pop() })')
    expect(paid).not.toContain('.navigationTitle(')
  })
})
