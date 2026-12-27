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

const scope = (items: ScopeItem[]): CalendarScope => ({ today: TODAY, signature: 'm|', chips: [], items, empty: null })
const html = (s: CalendarScope, date: string) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: s, mode: 'month', zone: NY, date }))

describe('month opens on today with its events below (flows 34, 36, 40)', () => {
  it('selects today and lists today’s events below the grid, staying in Month', () => {
    const out = html(scope([item('2026-11-30', { title: 'Today class' })]), TODAY)
    expect(out).toContain('Today · Mon, Nov 30')
    expect(out).toContain('Today class')
    expect(out).toMatch(/data-date="2026-11-30"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-date="2026-11-30"/)
    expect(out).not.toContain('view=day')
  })

  it('says Nothing today when today has no events', () => {
    const out = html(scope([]), TODAY)
    expect(out).toContain('Nothing today.')
  })

  it('another month opens on the 1st with that day selected and its events below', () => {
    const out = html(scope([item('2026-12-01', { title: 'Dec class' })]), '2026-12-01')
    expect(out).toContain('December 2026')
    expect(out).toContain('Dec class')
    expect(out).toMatch(/data-date="2026-12-01"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-date="2026-12-01"/)
  })

  it('a picked day lands in the address so Week and Day open on it (Dec 17, not Dec 3)', () => {
    const out = html(scope([]), '2026-12-01')
    expect(out).toContain('href="/calendar?view=month&amp;date=2026-12-17"')
    expect(out).toMatch(/data-date="2026-12-17"[^>]*aria-selected="false"|aria-selected="false"[^>]*data-date="2026-12-17"/)
  })

  it('a selected day without events says there are none', () => {
    const out = html(scope([]), '2026-12-01')
    expect(out).toContain('No events on this day.')
  })

  it('the selected day is filled dark with white, not light', () => {
    const out = html(scope([]), '2026-12-01')
    expect(out).toMatch(/data-date="2026-12-01"[^>]*bg-\[#4F7463\] text-white|bg-\[#4F7463\] text-white[^>]*data-date="2026-12-01"/)
  })
})

describe('a new player’s empty calendar uses the approved words', () => {
  const emptyScope = (): CalendarScope => ({ today: TODAY, signature: 'e|', chips: [], items: [], empty: { text: 'Nothing booked yet.', action: { label: 'Find a coach', path: '/find' } } })
  const list = (familyNew: boolean) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: emptyScope(), mode: 'list', zone: NY, date: TODAY, familyNew }))

  it('shows the bookings line with Find coaches and Group lessons', () => {
    const out = list(true)
    expect(out).toContain('Your bookings will appear here.')
    expect(out).toContain('Find coaches')
    expect(out).toContain('Compare rates and message a coach.')
    expect(out).toContain('Group lessons')
    expect(out).toContain('See times, levels and open spots.')
    expect(out).not.toContain('Nothing booked yet.')
  })

  it('a coach keeps the server’s empty text', () => {
    const out = list(false)
    expect(out).toContain('Nothing booked yet.')
    expect(out).not.toContain('Your bookings will appear here.')
  })
})
