import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// BUILD 70 family empty-Day Today -> scroll-to-now (no new visuals).
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('family today scrolls to now', () => {
  const views = app('CalendarReadOnlyViews.swift')
  it('day nav Today prefers onToday; day view drills it', () => {
    expect(views).toContain('var onToday: (() -> Void)? = nil')
    expect(views).toContain('if let onToday { onToday() } else { onMove(today) }')
    expect(views).toContain('idPrefix: "calendar.day", onToday: onToday')
  })
  it('now row carries a non-visual id computed like coach anchor', () => {
    expect(views).toContain('static let now = "calendar.readonly.now"')
    expect(views).toContain('metrics.anchorRow(entries: layout.entries, now: now, isToday: true)')
    expect(views).toContain('.id(nowRow == index ? ReadOnlyGrid.now')
  })
  it('host owns token + reader; day and month Todays bump it', () => {
    const host = app('CalendarReadOnlyHost.swift')
    expect(host).toContain('@State private var scrollNow = 0')
    expect(host).toContain('ScrollViewReader { proxy in')
    expect(host).toContain('proxy.scrollTo(id, anchor: .top)')
    expect(host).toContain('onToday: { onAnchor(scope.today); scrollNow += 1 }')
    expect(host).toContain('onToday: { onToday?(); scrollNow += 1 }')
  })
})
