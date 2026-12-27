import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import type { CalendarScope, ScopeItem } from '@/lib/calendar-scope'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const NY = 'America/New_York'
const TODAY = '2026-11-30'

let n = 0
const item = (date: string, over: Partial<ScopeItem> = {}): ScopeItem => ({
  id: `i${++n}`, kind: 'group', date, startsAt: `${date}T22:00:00Z`, endsAt: `${date}T23:00:00Z`, title: 'Junior Development', place: null, who: null, zoneNote: null, pay: null, status: null, clash: null,
  path: `/b/${n}`, whose: { key: 'me', label: 'I play', color: 1 }, ...over,
})

const scope = (items: ScopeItem[]): CalendarScope => ({ today: TODAY, signature: 'w|', chips: [], items, empty: null })
const html = (s: CalendarScope, date: string) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: s, mode: 'week', zone: NY, date }))

describe('week always offers Today (flow 35)', () => {
  it('scrolls to the now-line in the current week', () => {
    const out = html(scope([item(TODAY)]), TODAY)
    expect(out).toContain('href="#now"')
    expect(out).toContain('>Today<')
  })

  it('jumps back to the current week from another week', () => {
    const out = html(scope([item('2026-12-14')]), '2026-12-14')
    expect(out).toContain('>Today<')
    expect(out).toContain('date=2026-11-30')
  })
})
