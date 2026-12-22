import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('family week fit', () => {
  it('column fills outer/7 so 7 columns sum to the viewport', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('let columnWidth = max(0, outer.size.width / 7)')
    expect(ro).not.toContain('outer.size.width - ReadOnlyGrid.weekGutter')
  })
  it('keeps the kind edge on the raw kind (no kindDetail remap)', () => {
    const ro = app('CalendarReadOnlyViews.swift')
    expect(ro).toContain('KindStyle.typeColor($0.kind)')
    expect(ro).not.toContain('displayKind')
  })
})
