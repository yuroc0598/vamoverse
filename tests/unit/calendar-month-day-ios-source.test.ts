import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')

describe('Month date tap stays in Month (77-15)', () => {
  it('never kicks a month tap to the Day view', () => {
    expect(coach).toContain('CoachAgendaHost(mode: .month, choice: $choice, monthDate: $monthAnchor, monthDay: $monthDay, onDate: { _ in }, onToday: goToday)')
    expect(coach).not.toContain('stored = CalendarViewTab.day.rawValue')
  })

  it('toggles the tapped day and clears it on month moves and tab switches', () => {
    expect(views).toContain('monthDay.wrappedValue = (monthDay.wrappedValue == tapped ? nil : tapped)')
    expect(views).toContain('onMove: { monthDay.wrappedValue = nil; monthDate = $0 }')
    expect(coach).toContain('if chosen != .month { monthDay = nil }')
  })

  it('renders the tapped day details under the grid with the date highlighted', () => {
    expect(views).toContain('MonthDayDetails(date: day, items: scope.visibleItems(selected).filter { $0.date == day }')
    expect(views).toContain('struct MonthDayDetails: View')
    expect(views).toContain('calendar.month.day.\\(date)')
    expect(views).toContain('if cell.date == selectedDay { RoundedRectangle(cornerRadius: 8).strokeBorder(')
  })

  it('offers a one-tap current-month control back to the full month', () => {
    expect(views).toContain('calendar.month.clearDay')
    expect(views).toContain('onClearDay: { monthDay.wrappedValue = nil }')
  })
})
