import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import type { CalendarScope, PendingMoveInfo, ScopeItem } from '@/lib/calendar-scope'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const NY = 'America/New_York'
const TODAY = '2026-12-01'

let n = 0
const move = (which: 'current' | 'new', over: Partial<PendingMoveInfo> = {}): PendingMoveInfo => ({
  changeId: 'chg1', which, changes: ['time'], waitingFor: null, counts: null, ...over,
})
const item = (date: string, startsAt: string, endsAt: string, pendingMove: PendingMoveInfo, over: Partial<ScopeItem> = {}): ScopeItem => ({
  id: `p${++n}`, kind: 'group', date, startsAt, endsAt, title: 'Junior Development (10–14)', place: 'Fremont Tennis Center', who: 'Noah', zoneNote: null, pay: { key: 'paid', label: 'Paid' }, status: null, clash: null,
  path: `/b/${n}`, pendingMove, whose: { key: 'me', label: 'I play', color: 1 }, ...over,
})

const scope = (items: ScopeItem[]): CalendarScope => ({ today: TODAY, signature: 'p|', chips: [], items, empty: null })
const html = (s: CalendarScope, mode: 'list' | 'month') => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: s, mode, zone: NY, date: TODAY }))

describe('a waiting move shows both times while it waits (flow 266)', () => {
  const pair = [
    item(TODAY, `${TODAY}T21:00:00Z`, `${TODAY}T22:00:00Z`, move('current', { yourTurn: true })),
    item(TODAY, `${TODAY}T22:00:00Z`, `${TODAY}T23:00:00Z`, move('new', { yourTurn: true })),
  ]

  it('list shows the current and the new time dashed with Answer needed', () => {
    const out = html(scope(pair), 'list')
    expect(out).toContain('Current time · Fremont Tennis Center')
    expect(out).toContain('New time · Fremont Tennis Center')
    expect(out).toContain('>Answer needed</span>')
    expect(out).toContain('border-dashed')
  })

  it('list names who has to answer, or the class count', () => {
    const waiting = html(scope([item(TODAY, `${TODAY}T21:00:00Z`, `${TODAY}T22:00:00Z`, move('current', { waitingFor: 'Dave' }))]), 'list')
    expect(waiting).toContain('Waiting for Dave')
    const counted = html(scope([item(TODAY, `${TODAY}T21:00:00Z`, `${TODAY}T22:00:00Z`, move('current', { counts: { accepted: 5, declined: 0, pending: 1, total: 6 } }))]), 'list')
    expect(counted).toContain('5 of 6 accepted')
  })

  it('month marks both times with hollow dots and lists both below', () => {
    const out = html(scope(pair), 'month')
    expect(out).toContain('border-[#6B3FA0]')
    expect(out).toContain('Current time · Fremont Tennis Center')
    expect(out).toContain('New time · Fremont Tennis Center')
  })

  it('a place-only change renders as one normal entry', () => {
    const one = [item(TODAY, `${TODAY}T21:00:00Z`, `${TODAY}T22:00:00Z`, move('current', { changes: ['place'], yourTurn: true }))]
    const out = html(scope(one), 'list')
    expect(out).not.toContain('Current time')
    expect(out).not.toContain('Answer needed')
    expect(out).not.toContain('border-dashed')
    const month = html(scope(one), 'month')
    expect(month).not.toContain('border-[#6B3FA0]')
    expect(month).toContain('bg-[#6B3FA0]')
  })
})
