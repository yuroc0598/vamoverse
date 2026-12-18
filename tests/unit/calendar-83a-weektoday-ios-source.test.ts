import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Build 83 A follow-up: week-tab Today repositions even inside the current week.
const host = readFileSync('ios-native/Vamoverse/CalendarReadOnlyHost.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')

describe('week Today re-scrolls to today', () => {
  it('week header wires Today through a tick the sheet pager observes', () => {
    expect(host).toContain('onToday: { onAnchor(scope.today); scrollNow += 1 }, todayTick: scrollNow)')
    expect(host).toContain('part: .sheet, todayTick: scrollNow)')
    expect(views).toContain('var onToday: (() -> Void)? = nil\n    var todayTick = 0')
    expect(views).toContain('.onChange(of: todayTick) { _, _ in hproxy.scrollTo(weekWindowStartID(model), anchor: .leading) }')
  })
})
