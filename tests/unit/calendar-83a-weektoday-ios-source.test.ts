import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Build 83 A follow-up: week-tab Today repositions even inside the current week.
const host = readFileSync('ios-native/Vamoverse/CalendarReadOnlyHost.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')

describe('week Today repositions to today', () => {
  it('week Today bumps a tick the sheet observes', () => {
    expect(host).toContain('scrollNow += 1')
    expect(host).toContain('part: .sheet, todayTick: scrollNow)')
    expect(host).toContain('.onChange(of: scrollNow)')
    expect(views).toContain('var todayTick = 0')
  })
  it('today repositions by rebuilding the full week with no scroll realignment', () => {
    expect(views).not.toContain('weekWindowStartID')
    expect(views).not.toContain('hproxy.scrollTo')
    expect(views).toContain('let columnWidth = max(0, outer.size.width / 7)')
  })
})
