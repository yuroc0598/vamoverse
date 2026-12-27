import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')
const goToday = coach.slice(coach.indexOf('private func goToday()'), coach.indexOf('private var selection'))

describe("Calendar Today respects the current view (77-14)", () => {
  it('never switches views from Today', () => {
    expect(goToday).not.toContain('selection.wrappedValue')
    expect(goToday).not.toContain('stored =')
  })

  it('scrolls List to today via the scroll token', () => {
    expect(goToday).toContain('case .list:')
    expect(coach).toContain('scrollToken: todayStamp')
    expect(views).toContain('proxy.scrollTo("agenda.section.today"')
  })

  it('lands Day on today and Week on the week containing today, staying put', () => {
    expect(goToday).toContain('case .day, .week:')
    expect(goToday).toContain('dayDate = today')
    expect(goToday).toContain('anchor = today')
  })

  it('returns Month to the current month, staying put', () => {
    expect(goToday).toContain('case .month:')
    expect(goToday).toContain('monthAnchor = nil')
  })
})
