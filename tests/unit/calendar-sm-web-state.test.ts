import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { calendarState } from '@/lib/calendar-view'
import type { CalendarScope, ScopeItem } from '@/lib/calendar-scope'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const VIEWS = ['list', 'day', 'week', 'month'] as const
const TODAY = '2026-11-30'

describe('returning to the same view, week and filter (flow 222)', () => {
  it('restores the saved date and filter when they are in the current week', () => {
    expect(calendarState({}, { today: TODAY, saved: 'week', savedDate: '2026-12-02', savedWho: 'teach', fallback: 'list', available: VIEWS }))
      .toEqual({ view: 'week', date: '2026-12-02', who: 'teach' })
  })

  it('falls back to today when the saved date is another week or broken', () => {
    expect(calendarState({}, { today: TODAY, saved: 'week', savedDate: '2026-12-09', savedWho: 'teach', fallback: 'list', available: VIEWS }))
      .toEqual({ view: 'week', date: TODAY, who: null })
    expect(calendarState({}, { today: TODAY, saved: 'week', savedDate: 'garbage', fallback: 'list', available: VIEWS }))
      .toEqual({ view: 'week', date: TODAY, who: null })
  })

  it('an explicit date and filter always win over the saved ones', () => {
    expect(calendarState({ view: 'month', date: '2026-12-25', who: 'me' }, { today: TODAY, saved: 'week', savedDate: '2026-12-02', savedWho: 'teach', fallback: 'list', available: VIEWS }))
      .toEqual({ view: 'month', date: '2026-12-25', who: 'me' })
  })
})

describe('a who= link opens Calendar with that chip selected (flow 111)', () => {
  let n = 0
  const item = (whose: string, title: string): ScopeItem => ({
    id: `w${++n}`, kind: 'lesson', date: TODAY, startsAt: `${TODAY}T22:00:00Z`, endsAt: `${TODAY}T23:00:00Z`, title, place: null, who: null, zoneNote: null, pay: null, status: null, clash: null,
    path: `/b/w${n}`, whose: { key: whose, label: whose, color: 1 },
  })
  const scope = (sig: string): CalendarScope => ({
    today: TODAY, signature: sig,
    chips: [{ key: 'all', label: 'All', color: null }, { key: 'kid0', label: 'Noah', color: 1 }, { key: 'kid1', label: 'Leo', color: 2 }],
    items: [item('kid0', 'Noah lesson'), item('kid1', 'Leo lesson')], empty: null,
  })
  const html = (who: string | null, sig: string) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scope(sig), mode: 'list', zone: 'America/New_York', date: TODAY, who }))

  it('selects the chip by label and shows only that kid', () => {
    const out = html('Noah', 'w1|')
    expect(out).toContain('Noah lesson')
    expect(out).not.toContain('Leo lesson')
    expect(out).toMatch(/aria-pressed="true"[^>]*>Noah</)
  })

  it('selects the chip by key', () => {
    const out = html('kid1', 'w2|')
    expect(out).toContain('Leo lesson')
    expect(out).not.toContain('Noah lesson')
  })

  it('an unknown who= leaves everyone selected', () => {
    const out = html('Zed', 'w3|')
    expect(out).toContain('Noah lesson')
    expect(out).toContain('Leo lesson')
  })
})
