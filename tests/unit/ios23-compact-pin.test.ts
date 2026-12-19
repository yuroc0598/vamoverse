import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// UX-1 verdict (SE): the day timeline must compact entry cards on small
// phones, like the week grid already does.
const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')

describe('day timeline compaction on small phones', () => {
  it('entryBlocks takes a width-driven compact flag (no hardcoded false)', () => {
    expect(grid).toContain('entryBlocks(width: outer.size.width, compact: outer.size.width <= GridConstants.compactWidth)')
    expect(grid).toContain('private func entryBlocks(width: CGFloat, compact: Bool)')
    expect(grid).not.toContain('highlighted: highlighted, compact: false,')
  })

  it('pins the SE width threshold', () => {
    expect(grid).toContain('static let compactWidth: CGFloat = 375')
  })

  it('week grid stays always-compact', () => {
    expect(grid).toContain('highlighted: highlighted, compact: true,')
  })
})
