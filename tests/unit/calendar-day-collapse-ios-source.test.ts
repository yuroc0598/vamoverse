import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Item-23 redo: secondary-controls collapse (mechanism) + timeline gain.
// Entry cards UNCHANGED (no card compaction).
const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')

describe('day header secondary collapse on deep scroll', () => {
  it('canvas reports its scroll offset', () => {
    expect(grid).toContain('var onOffsetChange: ((CGFloat) -> Void)? = nil')
    expect(grid).toContain('.onPreferenceChange(GridOffsetKey.self) { viewport.offset = $0; onOffsetChange?($0) }')
  })

  it('screen collapses week strip + status line past the offset, keeping title nav', () => {
    expect(grid).toContain('@State private var secondaryCollapsed = false')
    expect(grid).toContain('if view == .day, !secondaryCollapsed {')
    expect(grid).toContain('if !secondaryCollapsed || status.showsRetry {')
    expect(grid).toContain('onOffsetChange: { secondaryCollapsed = $0 > GridConstants.collapseOffset })')
  })

  it('pins the collapse threshold (two day-hour rows)', () => {
    expect(grid).toContain('static let collapseOffset: CGFloat = 132')
  })

  it('entry cards carry no width-driven compaction', () => {
    expect(grid).not.toContain('compactWidth')
    expect(grid).not.toContain('entryBlocks(width: outer.size.width, compact:')
  })
})
