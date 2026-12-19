import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Item-2: List type filter — anchored dropdown with Tabler glyphs, palette,
// keyboard (mock vvSymbols + typeMenu). No Menu/checkmark-only.
const views = readFileSync('ios-native/Vamoverse/CalendarAgendaViews.swift', 'utf8')
const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const glyphs = readFileSync('ios-native/VamoKit/Sources/VamoKit/VamoTypeGlyph.swift', 'utf8')

describe('type filter anchored dropdown', () => {
  it('uses an anchored overlay menu, not a Menu', () => {
    const chip = views.slice(views.indexOf('struct CalendarTypeChip'), views.indexOf('private struct TypeChipLook'))
    expect(chip).not.toMatch(/[^A-Za-z]Menu \{/)
    expect(views).toContain('.overlay(alignment: .topTrailing)')
    expect(views).toContain('TypeFilterMenu')
    expect(views).toContain('calendar.typeFilter.menu')
    expect(views).toContain('calendar.typeFilter.option.\\(option.rawValue)')
  })

  it('rows carry glyph + label + Tabler check on selected, with roving focus ids', () => {
    expect(views).toContain('VamoTypeGlyph(kind: option.typeGlyph')
    expect(views).toContain('VamoTypeGlyph(kind: .check')
    expect(views).toContain('@FocusState private var focusedOption')
    expect(views).toContain('.focused(focusedOption, equals: option)')
  })

  it('keyboard: arrows/home/end move, Esc refocuses chip, Tab closes', () => {
    for (const k of ['.downArrow', '.upArrow', '.home', '.end', '.escape', '.tab']) expect(views).toContain(`.onKeyPress(${k})`)
    expect(views).toContain('chipFocused = true')
  })

  it('filtered chip takes the type fill/ink/ring (mock typeChip)', () => {
    expect(views).toContain('TypeChipLook')
    expect(views).toContain('.strokeBorder(filter.ink)')
  })
})

describe('Tabler glyph port (mock vvSymbols, 8 paths)', () => {
  it('covers all six options + check + chevron', () => {
    for (const k of ['apps', 'user', 'users', 'ballTennis', 'tent', 'trophy', 'check', 'chevronDown']) {
      expect(glyphs).toContain(k)
    }
    expect(glyphs).toContain('public enum VamoTypeGlyphKind')
  })

  it('keeps mock geometry anchors', () => {
    expect(glyphs).toContain('CGRect(x: 3, y: 3, width: 18, height: 18)') // ball
    expect(glyphs).toContain('CGPoint(x: 12, y: 4)') // tent apex + trophy stem
    expect(glyphs).toContain('CGPoint(x: 5, y: 12)') // check start
    expect(glyphs).toContain('addArc(center: CGPoint(x: 12, y: 12), radius: 5') // cup bowl
    expect(glyphs).toContain('lineCap: .round, lineJoin: .round')
  })

  it('maps every filter case to a glyph', () => {
    expect(coach).toContain('var typeGlyph: VamoTypeGlyphKind')
    expect(coach).toContain('case .tournament: .trophy')
  })
})

describe('type palette (mock VVTYPE)', () => {
  it('pins the five fills', () => {
    for (const hex of ['0xE7F0FB', '0xF0EAFA', '0xFBF1DA', '0xDFF3F2', '0xF7E8F6']) expect(coach).toContain(hex)
  })
})
