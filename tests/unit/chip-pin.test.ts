import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Type chip never truncates: sizes to content, wins compression, stays one line.
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('type chip compression', () => {
  it('sizes to content with priority inside the wrapping rail', () => {
    const views = app('CalendarAgendaViews.swift')
    expect(views).toContain('.fixedSize(horizontal: true, vertical: false)')
    expect(views).toContain('.layoutPriority(1)')
    expect(views).toContain('.lineLimit(1)')
    expect(views).not.toContain('ScrollView(.horizontal, showsIndicators: false)')
    expect(views).toContain('AgendaFlow {')
  })
})
