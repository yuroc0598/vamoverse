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
  id: `i${++n}`, kind: 'group', date, startsAt: `${date}T22:00:00Z`, endsAt: `${date}T23:00:00Z`, title: 'Junior Development', place: 'Fremont Tennis Center', who: 'Noah · Alex Rivera', zoneNote: null, pay: null, status: null, clash: null,
  path: `/b/${n}`, whose: { key: 'teach', label: 'Teach', color: 1 },
  pendingMove: { changeId: 'c1', which: 'new', changes: ['time'], waitingFor: 'Ava, Ethan, Lily +3 more', counts: null, yourTurn: false }, ...over,
})

const scope = (items: ScopeItem[]): CalendarScope => ({ today: TODAY, signature: 'l|', chips: [{ key: 'all', label: 'All', color: 0 }], items, empty: null })
const html = (s: CalendarScope) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: s, mode: 'list', zone: NY, date: TODAY }))

describe('list right column (flow 266)', () => {
  it('fixes the right column at 76 px and wraps its words', () => {
    const out = html(scope([item(TODAY)]))
    expect(out).toContain('w-[76px]')
    expect(out).toContain('break-words')
    expect(out).not.toContain('whitespace-nowrap')
  })
})
