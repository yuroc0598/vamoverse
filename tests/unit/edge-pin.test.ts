import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Item-13 family/coach-legacy edge: type colour on every Day/Week block path.
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('day/week type edge', () => {
  it('family epCard draws the kind edge (dashed or not)', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('.background(EP.tintMint, in: shape)')
    expect(ro).toContain('RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? EP.sage).frame(width: 3)')
  })
  it('family legacyCard draws the kind edge with the slot-ink fallback', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? ink).frame(width: 3)')
    expect(ro).toContain('if entry.kind != .available')
  })
  it('coach legacyCard draws the kind edge with the teach/tint fallback (coach ep unchanged)', () => {
    const grid = app('CalendarDayGrid.swift')
    expect(grid).toContain('fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? (isTeaching ? teachInk : tint)).frame(width: 3)')
    expect(grid).toContain('fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? EP.sage).frame(width: 3)')
  })
})
