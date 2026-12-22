import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('family week paging', () => {
  it('columnWidth fills the viewport: outer already excludes the gutter', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('let columnWidth = max(0, outer.size.width / 7)')
    expect(ro).not.toContain('outer.size.width - ReadOnlyGrid.weekGutter')
  })
  it('no scroll inset or snap layout remains', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    const coach = app('CalendarDayGrid.swift')
    expect(ro).not.toContain('.contentMargins(0, for: .scrollContent)')
    expect(ro).not.toContain('.scrollTargetLayout()')
    expect(ro).not.toContain('DaySnapPaging')
    expect(coach).not.toContain('DaySnapPaging')
  })
  it('a horizontal drag hops exactly one week in both roles', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('abs(dx) > abs(dy)')
    expect(ro).toContain('let next = hop(7)')
    expect(ro).toContain('let prev = hop(-7)')
    const coach = app('CalendarDayGrid.swift')
    expect(coach).toContain('abs(dx) > abs(dy)')
    expect(coach).toContain('onWeekSwipe: { move($0) }')
    expect(coach).toContain('steps * 7')
  })
})
