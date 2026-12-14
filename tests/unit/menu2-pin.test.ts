import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Type-chip touch target recut: 31pt layout, 44pt hit from behind, nothing above the pill.
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('type chip touch target', () => {
  it('extends hit behind the label, never above it', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('.frame(minWidth: 44, minHeight: 44)')
    expect(views).toContain('.contentShape(Rectangle())')
    expect(views).toContain('.background {')
    expect(views).not.toContain('.overlay {\n            Color.clear')
  })
  it('keeps the 31pt chip visual (rail height unchanged)', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('.agendaChipLook(selected: filter != .all, minHeight: minHeight)')
  })
})
