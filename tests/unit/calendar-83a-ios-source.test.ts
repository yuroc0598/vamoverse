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
    expect(host).toContain('MonthDayDetails(date: shownDay, items: scope.visibleItems(selected).filter { $0.date == shownDay }')
    expect(host).toContain('onMove: { monthDay = nil; onAnchor($0) }')
    expect(host).toContain('.onChange(of: tab) { _, _ in monthDay = nil; roCollapsed = false }')
  })
  it('Today selects today and empty days show the empty state', () => {
    expect(host).toContain('if tab == .month { monthDay = today }')
    expect(views).toContain('calendar.month.day.empty')
  })
})

describe('shared type icons', () => {
  it('type menu options carry their Tabler type glyphs, check on selected', () => {
    expect(views).toContain('struct TypeFilterMenu')
    expect(views).toContain('VamoTypeGlyph(kind:')
    expect(views).toContain('VamoTypeGlyph(kind: .check, size: 18)')
    expect(views).not.toContain('Image(systemName: "checkmark")')
    expect(coach).toContain('var ink: Color')
  })
})

describe('creation matches All types', () => {
  it('group resolves, rows are colored per type, tournament opens the form', () => {
    expect(links).toContain('case "group": .newOffering(kind: "group", date: date, time: time)')
    expect(coach).toContain('case "group": return "Group lessons"')
    expect(coach).toContain('KindStyle.typeColor(item.key')
    expect(links).toContain('case "tournament": .newEvent(kind: "match", date: date)')
  })
})
