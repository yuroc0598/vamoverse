import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { buildEarlier } from '@/lib/calendar-agenda'
import type { CalendarScope, ScopeItem } from '@/lib/calendar-scope'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const NY = 'America/New_York'
const TODAY = '2026-11-30'

let n = 0
const item = (date: string, over: Partial<ScopeItem> = {}): ScopeItem => ({
  id: `i${++n}`, kind: 'lesson', date, startsAt: `${date}T22:00:00Z`, endsAt: `${date}T23:00:00Z`, title: 'Private lesson', place: null, who: null, zoneNote: null, pay: null, status: null, clash: null,
  path: `/b/${n}`, whose: { key: 'me', label: 'I play', color: 1 }, ...over,
})

const scope = (items: ScopeItem[]): CalendarScope => ({ today: TODAY, signature: 'm|', chips: [], items, empty: null })
const html = (s: CalendarScope) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: s, mode: 'list', zone: NY, date: TODAY }))

describe('earlier sessions (flow 32)', () => {
  it('buildEarlier lists the seven days before today that have sessions, oldest first', () => {
    const days = buildEarlier([item('2026-11-29'), item('2026-11-24'), item('2026-11-23'), item('2026-11-22'), item('2026-11-30'), item('2026-12-01')], TODAY)
    expect(days.map((d) => d.date)).toEqual(['2026-11-23', '2026-11-24', '2026-11-29'])
  })

  it('starts at today with an arrow that reveals earlier sessions above it', () => {
    const out = html(scope([item('2026-11-29', { title: 'Yesterday lesson' }), item('2026-11-30', { title: 'Today lesson' })]))
    expect(out).toContain('aria-label="Show earlier sessions, including yesterday"')
    expect(out).toContain('aria-expanded="false"')
    expect(out).toContain('id="today"')
    expect(out).toContain('Today lesson')
    expect(out).not.toContain('Yesterday lesson')
  })

  it('shows no arrow when there are no earlier sessions', () => {
    const out = html(scope([item('2026-11-30', { title: 'Today lesson' })]))
    expect(out).not.toContain('earlier sessions')
  })
})
