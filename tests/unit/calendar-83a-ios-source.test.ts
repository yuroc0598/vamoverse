import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Build 83 slice A: calendar, all roles.
const host = readFileSync('ios-native/Vamoverse/CalendarReadOnlyHost.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')
const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const links = readFileSync('ios-native/VamoKit/Sources/VamoKit/CoachAddLink.swift', 'utf8')

describe('month inline list, all roles', () => {
  it('date tap toggles the inline day, stays on month, clears on move and tab switch', () => {
    expect(host).toContain('onDate: { tapped in monthDay = tapped }')
    expect(host).toContain('MonthDayDetails(date: day, items: scope.visibleItems(selected).filter { $0.date == day }')
    expect(host).toContain('onMove: { monthDay = nil; onAnchor($0) }')
    expect(host).toContain('.onChange(of: tab) { _, _ in monthDay = nil }')
  })
  it('Today selects today and empty days show the empty state', () => {
    expect(host).toContain('monthDay = scope.today')
    expect(views).toContain('calendar.month.day.empty')
  })
})

describe('shared type icons', () => {
  it('type menu options carry their colored type icons, checkmark kept', () => {
    expect(views).toContain('Image(systemName: icon).foregroundStyle(option.color).accessibilityHidden(true)')
    expect(views).toContain('Image(systemName: "checkmark").accessibilityHidden(true)')
    expect(coach).toContain('var color: Color')
  })
})

describe('creation matches All types', () => {
  it('group resolves, rows are colored per type, tournament opens the form', () => {
    expect(links).toContain('case "group": .newOffering(kind: "group", date: date, time: time)')
    expect(coach).toContain('case "group": return "Group lesson"')
    expect(coach).toContain('KindStyle.typeColor(item.key')
    expect(links).toContain('case "tournament": .newEvent(kind: "match", date: date)')
  })
})
