import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Family Week fit: 3 columns exactly fill the scroll viewport (the -6 is dead by design:
// the GeometryReader sits after the gutter, so outer already excludes it).
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('family week fit', () => {
  it('column fills outer/3 so 3 columns sum to the viewport', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('let columnWidth = max(0, outer.size.width / 3)')
    expect(ro).not.toContain('outer.size.width - ReadOnlyGrid.weekGutter')
  })
  it('keeps the kind edge on the raw kind (no kindDetail remap)', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('KindStyle.typeColor($0.kind)')
    expect(ro).not.toContain('displayKind')
  })
})
