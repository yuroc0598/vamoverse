import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const host = readFileSync('ios-native/Vamoverse/CalendarReadOnlyHost.swift', 'utf8')
const views = readFileSync('ios-native/Vamoverse/CalendarReadOnlyViews.swift', 'utf8')

describe('read-only day strip collapse on deep scroll', () => {
  it('host shares sheet scroll state with the header part', () => {
    expect(host).toContain('@State private var roCollapsed = false')
    expect(host).toContain('.background(SheetScrollTracker { roCollapsed = $0 > ReadOnlyGrid.collapseOffset })')
    expect(host).not.toContain('.coordinateSpace(name: "ro.scroll")')
    expect(host).not.toContain('ReadOnlyViewTopKey')
    expect(host).toContain('hideStrip: roCollapsed')
  })

  it('header week strip gates on hideStrip, date nav stays', () => {
    expect(views).toContain('var hideStrip = false')
    expect(views).toContain('if !hideStrip {')
    expect(views).toContain('static let collapseOffset: CGFloat = 132')
  })

  it('sheet collapse reads the real scroller offset, no geometry readers', () => {
    expect(host).toContain('struct SheetScrollTracker: UIViewRepresentable')
    expect(host).toContain('addObserver(self, forKeyPath: "contentOffset"')
    expect(host).toContain('observeValue(forKeyPath keyPath:')
    expect(host).toContain('removeObserver(self, forKeyPath: "contentOffset")')
    expect(host).not.toContain('\\.contentOffset')
    expect(host).not.toContain('NSKeyValueObservation')
    expect(host).toContain('view.isUserInteractionEnabled = false')
    expect(host).toContain('VStack(spacing: 0) {')
    expect(host).not.toContain('GeometryReader')
    expect(host).not.toContain('onDeepScroll')
    expect(views).not.toContain('onDeepScroll')
    expect(views).not.toContain('visibleRows')
  })

  it('learner cards take the 91/9 type mix fill, not tintMint', () => {
    expect(views).toContain('let fill: Color')
    expect(views).toContain('KindStyle.typeFillMixed(kind)')
    expect(views).toContain('.background(fill, in: shape)')
  })
})
