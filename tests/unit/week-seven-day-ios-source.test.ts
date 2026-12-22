import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')
const readonly = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')
const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
describe('all-roles Week shows 7 days, tap headers, week swipe (87.1)', () => {
  it('sizes seven columns with no column snap', () => {
    expect(grid).toContain('weekGutter - 6) / 7')
    expect(readonly).toContain('outer.size.width / 7')
    expect(grid).not.toContain('DaySnapPaging')
    expect(readonly).not.toContain('DaySnapPaging')
  })
  it('taps short-name headers through to day detail', () => {
    expect(grid).toContain('onDayTap?(column.date)')
    expect(grid).toContain('calendar.weekHeader.\\(column.date)')
    expect(coach).toContain('onDay: { dayDate = $0; stored = CalendarViewTab.day.rawValue }')
    expect(readonly).toContain('Button { onDay(day.date) }')
  })
  it('swipes whole weeks in both roles, horizontal intent only', () => {
    expect(grid).toContain('onWeekSwipe?(1)')
    expect(grid).toContain('abs(dx) > abs(dy)')
    expect(readonly).toContain('let next = hop(7)')
    expect(readonly).toContain('abs(dx) > abs(dy)')
  })
  it('truncates short names in narrow columns', () => {
    expect(grid).toContain('.accessibilityLabel("\\(parts.dow) \\(parts.day)")')
    expect(readonly).toContain('.lineLimit(1)')
  })
})
