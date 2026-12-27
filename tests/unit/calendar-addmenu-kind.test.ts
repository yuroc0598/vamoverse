import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const card = readFileSync(new URL('../../src/components/calendar-card.tsx', import.meta.url), 'utf8')
const list = readFileSync(new URL('../../src/app/(app)/lessons/offerings-list.tsx', import.meta.url), 'utf8')

describe('every + menu entry for a session carries its kind (96)', () => {
  it('a private lesson opens the form with its kind', () => {
    expect(card).toContain("lesson: '/offerings/new?kind=private'")
    expect(list).toContain("'/offerings/new?kind=private&'")
  })
  it('no session entry opens the form without a kind', () => {
    for (const src of [card, list]) {
      const hrefs = src.match(/\/offerings\/new[^'"]*/g) ?? []
      expect(hrefs.length).toBeGreaterThan(0)
      for (const href of hrefs) expect(href).toContain('?kind=')
    }
  })
})
