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
  it('Month: the shared pill resets the month anchor through goToday', () => {
    const coach = app('CoachCalendar.swift')
    expect(coach).toContain('EPTodayPill(action: goToday)')
    expect(coach).toContain('monthAnchor = nil')
    expect(coach).toContain('monthDay = today')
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

describe('Build 82 Bank B agenda gaps', () => {
  it('#1 compact title scales and extra lines need height', () => {
    const grid = app('CalendarDayGrid.swift')
    expect(grid).toContain('minimumScaleFactor(compact ? 0.85 : 1)')
    expect(grid).toContain('entry.heightMinutes >= (compact ? 45 : 60)')
  })

  it('#3 empty slots follow the start cutoff like .available', () => {
    const metrics = kit('DayGridMetrics.swift')
    expect(metrics).toContain('slot.start >= cutoff')
    expect(metrics).toContain('GridLiveness.cutoff(after: now, timeZoneId: timeZoneId)')
    expect(metrics).not.toContain('slot.end > now')
    const grid = app('CalendarDayGrid.swift')
    expect(grid).toContain('start >= GridLiveness.cutoff(after: now, timeZoneId: week.timezone)')
    expect(grid).toContain('timeZoneId: model.providerTimezone ?? Business.timeZone.identifier')
  })

  it('#4 SeriesPendingRow taps through to its route, dashed Pending kept', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content }')
    expect(views).toContain('.accessibilityIdentifier("calendar.agenda.pending.\\(item.id)")')
    expect(views).toContain('dashed: true')
    expect(views).toContain('Text("Reply in To do")')
  })

  it('#5 chip bar shows full labels in wrapping rows, filter kept', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).not.toContain('ScrollView(.horizontal, showsIndicators: false)')
    expect(views).toContain('CalendarTypeChip(filter: typeFilter, minHeight: minHeight)')
    const look = readFileSync('ios-native/Vamoverse/CalendarAgendaLook.swift', 'utf8')
    expect(look).not.toContain('lineLimit')
  })

  it('#6 HomeScreen wires through + Show later', () => {
    const home = app('HomeScreen.swift')
    expect(home).toContain('extraDays: extraDays, through: windowEnd(')
    expect(home).toContain('onShowLater:')
    expect(home).toContain('CalendarAgenda.laterSpan')
    expect(home).toContain('agendaInput(today: today, zone: zone, extraDays: extraDays)')
  })
})
