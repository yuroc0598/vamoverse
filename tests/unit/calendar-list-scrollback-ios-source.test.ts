import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: Today on List scrolls back to the Today section (mock scrollTop 0).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('List Today scrollback', () => {
  it('Today tap bumps the stamp on List too, without switching views', () => {
    const coach = app('CoachCalendar.swift')
    expect(coach).toContain('case .list:')
    expect(coach.slice(coach.indexOf('private func goToday()'), coach.indexOf('private var selection'))).not.toContain('selection.wrappedValue')
  })
  it('List host takes the stamp and scrolls to the first section', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('var scrollToken: Int = 0')
    expect(views).toContain('ScrollViewReader { proxy in')
    expect(views).toContain('proxy.scrollTo("agenda.section.today", anchor: .top)')
    expect(views).toContain('.id(day.date == scope.today ? "agenda.section.today" : "agenda.section.\\(index)")')
  })
  it('List call site passes the stamp', () => {
    expect(app('CoachCalendar.swift')).toContain('onDate: { _ in }, scrollToken: todayStamp')
  })
})
