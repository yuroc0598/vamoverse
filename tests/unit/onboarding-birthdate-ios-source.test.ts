import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/OnboardingScreen.swift', 'utf8')

describe('child birth year requires an explicit pick, never a guessed default (UX-1 #109)', () => {
  it('Choose opens the shared year sheet without assigning a year', () => {
    expect(screen).toContain('Button { kidYearShown = true }')
    expect(screen).toContain('BirthYearSheet(years: kidYears, selected: kidYear) { kidYear = $0 }')
  })

  it('an unpicked year stays nil so the required-field error can surface', () => {
    expect(screen).toContain('var kidYear: Int? = nil')
    expect(screen).toContain('var birthYear: Int? = nil')
    expect(screen).toContain('copy("kidYearNeeded", "Choose the birth year.")')
  })

  it('the draft sends the year and no day', () => {
    expect(screen).toContain('birthDate: nil, level: $0.levelInput,')
    expect(screen).toContain('birthYear: $0.birthYear')
  })
})
