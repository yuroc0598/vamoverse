import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/FindScreen.swift', 'utf8')
const sheets = readFileSync('ios-native/Vamoverse/FindFilterSheets.swift', 'utf8')

describe('Find filter sheets routing (frame 27: day chip must open the Day sheet)', () => {
  it('wires each When/Price chip to its own sheet kind', () => {
    expect(screen).toContain('identifier: "find.day") { open(.dates) }')
    expect(screen).toContain('identifier: "find.time") { open(.times) }')
    expect(screen).toContain('identifier: "find.price") { open(.price) }')
  })

  it('presents each sheet kind as its own sheet content', () => {
    expect(sheets).toContain('case .dates: FindDateSheet(filters: $filters, today: today)')
    expect(sheets).toContain('case .times: FindTimeSheet(filters: $filters, today: today)')
    expect(sheets).toContain('case .price: FindPriceSheet(filters: $filters)')
  })

  it('has exactly one sheet host driven by the sheet state', () => {
    expect(screen.match(/\.sheet\(item: \$sheet\)/g)).toHaveLength(1)
    expect(screen).toContain('@State private var sheet: FindSheet?')
  })

  it('makes the whole More row tappable, not just the text (frame 120)', () => {
    expect(screen).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
    expect(screen).toContain('.contentShape(Rectangle())')
  })
})
