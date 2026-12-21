import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')

describe('provider nav bar stays hidden with a working Back in every state (CTO nav visibility)', () => {
  it('hides the system toolbar at the body level, not only on the loaded visitor', () => {
    expect(screen).toContain('.navigationBarTitleDisplayMode(.inline)\n        .toolbar(.hidden)')
    expect(screen).not.toContain('            .toolbar(.hidden)\n            .checkoutSession')
  })

  it('shows a Back overlay while neither branch has loaded', () => {
    expect(screen).toContain('.overlay(alignment: .topLeading) {')
    expect(screen).toContain('if branchShown == .none {')
    expect(screen).toContain('loadingBackButton()')
  })

  it('tracks the shown branch on appear so success never doubles the Back', () => {
    expect(screen).toContain('@State private var branchShown = Branch.none')
    expect(screen).toContain('.onAppear { branchShown = .mine }')
    expect(screen).toContain('.onAppear { branchShown = .visitor }')
  })

  it('shares one dismiss-backed Back affordance in the band and the overlay', () => {
    expect(screen).toContain('private func providerBackButton() -> some View')
    expect(screen).toContain('HStack(spacing: 8) {\n            providerBackButton()')
    expect(screen).toContain('.accessibilityIdentifier("provider.back")')
  })
})
