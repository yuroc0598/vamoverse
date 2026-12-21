import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const layout = readFileSync('ios-native/VamoKit/Sources/VamoKit/DayGridLayout.swift', 'utf8')
const readonly = readFileSync('ios-native/VamoKit/Sources/VamoKit/CalendarReadOnly.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')
describe('player grid blocks show the child name (#53)', () => {
  it('threads the server who line through the grid layout', () => {
    expect(layout).toContain('public var who: String? = nil')
    expect(readonly).toContain('who: item.who')
  })
  it('renders the who line in both readonly card variants', () => {
    expect(views).toContain('if let who = entry.who, !who.isEmpty {')
  })
})
