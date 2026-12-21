import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const ro = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')
const coach = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')

describe('week today line on both renderers with stateless Wed-reachable day-snap (UX-1 #1/#2)', () => {
  it('the player week draws the current time line in the today column only, with hit testing off', () => {
    expect(ro).toContain('if day.isToday, let top = weekNowTop(model: model, zone: zone) {')
    expect(ro).toContain('.allowsHitTesting(false)')
    expect(ro).toContain('.accessibilityIdentifier("calendar.readonly.week.nowLine")')
    expect(ro).toContain('guard minutes >= model.windowStartMinutes && minutes < model.windowEndMinutes else { return nil }')
  })

  it('the coach week draws the current time line window-relative in the today column only, with hit testing off', () => {
    expect(coach).toContain('if isToday(column), let top = weekNowTop() {')
    expect(coach).toContain('.allowsHitTesting(false)')
    expect(coach).toContain('.accessibilityIdentifier("calendar.week.nowLine")')
    expect(coach).toContain('return y(minutes - week.windowStartMinute)')
  })

  it('the shared snap clamps one step off the original target with no live-offset state', () => {
    expect(coach).toContain('let base = Int((context.originalTarget.rect.minX / columnWidth).rounded())')
    expect(coach).toContain('let stepped = min(max(proposed, base - 1), base + 1)')
    expect(coach).toContain('DaySnapPaging(columnWidth: columnWidth, maxStart: max(0, week.columns.count - 3))')
    expect(ro).toContain('DaySnapPaging(columnWidth: columnWidth, maxStart: max(0, model.days.count - 3))')
    expect(ro).not.toContain('snapJump')
    expect(ro).not.toContain('WeekScrollOffsetKey')
    expect(coach).not.toContain('snapJump')
  })

  it('both week pagers keep 3 phone columns', () => {
    expect(ro).toContain('let columnWidth = max(0, outer.size.width / 3)')
    expect(coach).toContain('let columnWidth = max(0, (outer.size.width - GridConstants.weekGutter - 6) / 3)')
  })
})
