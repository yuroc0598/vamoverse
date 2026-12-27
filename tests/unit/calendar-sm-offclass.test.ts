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
  path: `/b/${n}`, whose: { key: 'k-noah', label: 'Noah', color: 2 }, ...over,
})

const off = (date: string): ScopeItem => item(date, { status: { key: 'off_class', label: 'Off this class' }, who: 'Noah · Alex Rivera' })
const scope = (items: ScopeItem[]): CalendarScope => ({ today: TODAY, signature: 'o|', chips: [{ key: 'all', label: 'All', color: 0 }], items, empty: null })
const html = (s: CalendarScope, mode: 'list' | 'month', date: string) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: s, mode, zone: NY, date }))

describe('off-class rows (flow 267)', () => {
  it('strikes the List title and shows the red Off this class label', () => {
    const out = html(scope([off(TODAY)]), 'list', TODAY)
    expect(out).toContain('Off this class')
    expect(out).toContain('line-through')
    expect(out).not.toContain('Cancelled')
  })

  it('keeps off-class rows out of the Month list', () => {
    const out = html(scope([off(TODAY)]), 'month', TODAY)
    expect(out).not.toContain('Off this class')
  })
})
