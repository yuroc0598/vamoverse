import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const readOnly = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')
const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')
const agenda = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')

describe('read-only grids carry the invited Pending text; List and Month paths verified (UX-2 #54/82)', () => {
  it('keys the Pending label on invited-only, series included, leaving other states unrelabeled', () => {
    expect(readOnly).toContain('private var showsPending: Bool { item?.status?.key == "invited" }')
    expect(readOnly).toContain('if showsPending {')
    expect(readOnly).toContain('Text("Pending").font(.caption2.weight(.bold)).foregroundStyle(EP.readable).lineLimit(1)')
  })

  it('wires the label through the Day and Week read-only card usages', () => {
    expect(readOnly).toContain('ReadOnlyEntryCard(entry: entry, item: items[entry.sourceId], zone: zone, compact: false, clash: clash.contains(entry.id))')
    expect(readOnly).toContain('ReadOnlyEntryCard(entry: entry, item: lookup[entry.sourceId], zone: zone, compact: true)')
  })

  it('leaves the coach Day grid and the Month dots untouched', () => {
    expect(grid).not.toContain('Text("Pending")')
  })

  it('the Month branch matches the selected-day List condition for the Pending row', () => {
    const month = agenda.split('struct MonthDayDetails')[1]
    expect(month).toContain('if item.series != nil || CalendarAgenda.isSingleInvite(item) {')
    expect(month).toContain('SeriesPendingRow(item: item, zone: zone)')
    expect(month).not.toContain('if item.series != nil {')
  })
})
