import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const goToday = coach.slice(coach.indexOf('private func goToday()'), coach.indexOf('private var selection'))
const home = readFileSync('ios-native/Vamoverse/HomeScreen.swift', 'utf8')

describe('Month Today selects today (79-5)', () => {
  it('coach: Today clears the month anchor and selects scope today', () => {
    expect(goToday).toContain('case .month:')
    expect(goToday).toContain('monthAnchor = nil')
    expect(goToday).toContain('monthDay = today')
    expect(goToday).not.toContain('selection.wrappedValue')
  })

  it('player: Today stays in month on the current-month anchor', () => {
    expect(home).toContain('if tab == .month { anchor = t } else { anchor = t; tab = .day }')
  })
})
