import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Family Week paging unit: 3 columns exactly fill the scroll viewport; snap stride == layout stride.
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('family week paging', () => {
  it('columnWidth fills the viewport: outer already excludes the gutter', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('let columnWidth = max(0, outer.size.width / 3)')
    expect(ro).not.toContain('outer.size.width - ReadOnlyGrid.weekGutter')
  })
  it('no automatic content inset shifts the stride', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('.contentMargins(0, for: .scrollContent)')
  })
  it('snap stride is the same columnWidth, stepping at most one column off the original target (DaySnapPaging)', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('DaySnapPaging(columnWidth: columnWidth, maxStart: max(0, model.days.count - 3))')
    expect(ro).toContain('.scrollTargetLayout()')
    const coach = app('CalendarDayGrid.swift')
    expect(coach).toContain('DaySnapPaging(columnWidth: columnWidth, maxStart: max(0, week.columns.count - 3))')
    expect(coach).toContain('let base = Int((context.originalTarget.rect.minX / columnWidth).rounded())')
    expect(coach).toContain('let stepped = min(max(proposed, base - 1), base + 1)')
  })
})
