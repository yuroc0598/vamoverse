import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins for Yurong's ruling: the Today button is ALWAYS visible on
// every Calendar tab (Day/Week/Month/List), also when already on today.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('Today button always visible (build #9)', () => {
  it('Day/Week/List: the shared header pill is unconditional', () => {
    const coach = app('CoachCalendar.swift')
    expect(coach).not.toContain('showsToday')
    expect(coach).toContain('EPTodayPill(action: goToday)')
  })
  it('Month: the month-nav Today button is unconditional', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).not.toContain('showsToday')
    expect(views).toContain('.accessibilityIdentifier("calendar.month.today")')
  })
  it('no gating helper remains in VamoKit', () => {
    expect(kit('CoachCalendarChrome.swift')).not.toContain('showsToday')
  })
  it('List Today scrolls back to the first section (scrollToken), staying in List', () => {
    const coach = app('CoachCalendar.swift')
    expect(coach).toContain('scrollToken: todayStamp')
    expect(coach.slice(coach.indexOf('private func goToday()'), coach.indexOf('private var selection'))).not.toContain('selection.wrappedValue')
  })
})
