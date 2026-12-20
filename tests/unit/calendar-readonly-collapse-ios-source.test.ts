import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Dave strip: scroll state wired across the ReadOnlyHost header/sheet split
// (DayGrid-only misses the read-only calendar).
const host = readFileSync('ios-native/Vamoverse/CalendarReadOnlyHost.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')

describe('read-only day strip collapse on deep scroll', () => {
  it('host shares sheet scroll state with the header part', () => {
    expect(host).toContain('@State private var roCollapsed = false')
    expect(host).toContain('onDeepScroll: { roCollapsed = $0 }')
    expect(host).not.toContain('.coordinateSpace(name: "ro.scroll")')
    expect(host).not.toContain('ReadOnlyViewTopKey')
    expect(host).toContain('hideStrip: roCollapsed')
  })

  it('header week strip gates on hideStrip, date nav stays', () => {
    expect(views).toContain('var hideStrip = false')
    expect(views).toContain('if !hideStrip {')
    expect(views).toContain('static let collapseOffset: CGFloat = 132')
  })

  it('sheet collapse uses hour-row visibility, no geometry readers', () => {
    expect(host).toContain('VStack(spacing: 0) {')
    expect(views).toContain('onDeepScroll?(!watched.isEmpty && watched.isDisjoint(with: visibleRows))')
    expect(host).not.toContain('GeometryReader')
  })

  it('learner cards take the 91/9 type mix fill, not tintMint', () => {
    expect(views).toContain('let fill: Color')
    expect(views).toContain('KindStyle.typeFillMixed(kind)')
    expect(views).toContain('.background(fill, in: shape)')
  })
})
