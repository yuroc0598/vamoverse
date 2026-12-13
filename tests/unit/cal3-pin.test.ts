import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// 6.7 item 5: calendar header/day-strip residuals (locked spec v5).
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('calendar header band (spec 80, title 27.4/30.2)', () => {
  const cal = app('CoachCalendar.swift')
  it('title natural (MATCH), row 43, pad 21, gap 16, seg inner +2 via buttonHeight 46 (80-132)', () => {
    expect(cal).not.toContain('.frame(height: 30.2)')
    expect(cal).toContain('.padding(.top, 21)')
    expect(cal).toContain('.frame(minHeight: CoachCalendarChrome.target)')
    expect(cal).toContain('VStack(alignment: .leading, spacing: 16)')
    expect(cal).toContain('buttonHeight: 46,')
    expect(cal).not.toContain('.padding(.vertical, 1)')
  })
})
describe('chip rail (138-172 h34, gaps 6)', () => {
  const host = app('CoachScopeHost.swift')
  const look = app('CalendarAgendaLook.swift')
  it('scope host padTop 5 / bottom 6, coach chips 34 via param, family default untouched', () => {
    expect(host).toContain('bottomPadding: 6)')
    expect(host).toContain('.padding(.top, 5)')
    expect(host).toContain('minHeight: 34)')
    expect(look).toContain('var minHeight: CGFloat = 31')
    expect(look).toContain('.frame(minHeight: minHeight)')
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('var minHeight: CGFloat = 31')
    expect(views).toContain('agendaChipLook(selected: selected == chip.key, minHeight: minHeight)')
  })
})
describe('day strip + nav (178-222, nav 228-272)', () => {
  const grid = app('CalendarDayGrid.swift')
  it('green spacing 6, week bottom 11, week sheet top 10 (grid 245.75), weekHeader 38', () => {
    expect(grid).toContain('VStack(alignment: .leading, spacing: 6)')
    expect(grid).toContain('bottomPadding: view == .day ? 4 : 11)')
    expect(grid).toContain('.padding(.top, 10)')
    expect(grid).toContain('static let weekHeader: CGFloat = 38')
  })
})
describe('month untouched (6.6 values)', () => {
  const views = app('CalendarAgendaViews.swift')
  it('spacing 8, controlsGap top, bottom 10, grid top 8, chip param defaulted', () => {
    expect(views).toContain('VStack(alignment: .leading, spacing: 8)')
    expect(views).toContain('}, bottomPadding: 10)')
    expect(views).toContain('.padding(.top, EmeraldPearl.Geometry.controlsGap)')
    expect(views).toContain('.padding(.top, part == .grid ? 8 : 0)')
    expect(views).not.toContain('gridTopPadding')
    expect(views).toContain('var minHeight: CGFloat = 31')
  })
})

describe('week nav-to-sheet gap 10 (spec 232; month untouched)', () => {
  const grid = app('CalendarDayGrid.swift')
  const views = app('CalendarAgendaViews.swift')
  it('week bottom 11 (sheet 232)', () => {
    expect(grid).toContain('bottomPadding: view == .day ? 4 : 11)')
  })
})
