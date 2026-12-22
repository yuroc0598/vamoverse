import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const ro = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')
const coach = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')

describe('week today line on both renderers with whole-week paging (UX-1 #1/#2)', () => {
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

  it('both week pagers step whole weeks with no live-offset state', () => {
    expect(coach).toContain('onWeekSwipe: { move($0) }')
    expect(coach).toContain('steps * 7')
    expect(ro).toContain('let next = hop(7)')
    expect(ro).not.toContain('snapJump')
    expect(ro).not.toContain('WeekScrollOffsetKey')
    expect(coach).not.toContain('snapJump')
    expect(coach).not.toContain('DaySnapPaging')
    expect(ro).not.toContain('DaySnapPaging')
  })

  it('both week pagers keep 7 phone columns', () => {
    expect(ro).toContain('let columnWidth = max(0, outer.size.width / 7)')
    expect(coach).toContain('let columnWidth = max(0, (outer.size.width - GridConstants.weekGutter - 6) / 7)')
  })
})
