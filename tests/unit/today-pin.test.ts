import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// BUILD 70: Today jumps to Day from any view (existing controls only).
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('today jumps to day', () => {
  const cal = app('CoachCalendar.swift')
  it('coach pill switches mode via selection, sets today, bumps stamp', () => {
    expect(cal).toContain('if tab != .day { selection.wrappedValue = .day }')
    expect(cal).toContain('dayDate = today')
    expect(cal).toContain('anchor = today')
    expect(cal).toContain('todayStamp += 1')
    expect(cal).toContain('onToday: goToday')
  })
  it('month nav Today prefers onToday, falls back to onMove', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('var onToday: (() -> Void)? = nil')
    expect(views).toContain('if let onToday { onToday() } else { onMove(today) }')
  })
  it('family month Today jumps to Day with today anchor', () => {
    const home = app('HomeScreen.swift')
    expect(home).toContain('onToday: { anchor = CalendarAgenda.today(zone: data.zone) ?? anchor; tab = .day }')
    const ro = app('CalendarReadOnlyHost.swift')
    expect(ro).toContain('var onToday: (() -> Void)? = nil')
  })
  it('day grid anchors to now on load (existing mechanism)', () => {
    expect(cal).toContain('.id(gridIdentity)')
    const grid = app('CalendarDayGrid.swift')
    expect(grid).toContain('reader.scrollTo(layout.rows[row].id, anchor: .top)')
  })
})
