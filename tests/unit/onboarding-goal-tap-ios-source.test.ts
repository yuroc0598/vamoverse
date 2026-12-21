import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/OnboardingScreen.swift', 'utf8')

describe('goal and interest rows are tappable across the full row (UX-1 #107)', () => {
  it('the pick row declares an explicit full-width content shape', () => {
    const pick = screen.slice(screen.indexOf('private func pick('))
    expect(pick).toContain('.contentShape(Rectangle())')
    expect(pick).toContain('.buttonStyle(.plain)')
  })
})
