import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import type { CalendarScope, ScopeItem } from '@/lib/calendar-scope'

const TODAY = '2026-12-04'
const NY = 'America/New_York'
const me = { key: 'me', label: 'I play', color: 1 }

let n = 0
const item = (date: string, over: Partial<ScopeItem> = {}): ScopeItem => ({
  id: `i${++n}`, kind: 'lesson', date, startsAt: `${date}T22:00:00.000Z`, endsAt: `${date}T23:00:00.000Z`, title: `Lesson ${n}`, place: 'Fremont Tennis Center', who: 'Alex Rivera',
  zoneNote: null, pay: null, status: null, clash: null, path: `/b/b${n}`, whose: me, ...over,
})
const scope = (items: ScopeItem[]): CalendarScope => ({ today: TODAY, signature: 's', chips: [], items, empty: null })
const html = (items: ScopeItem[]) => renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope: scope(items), mode: 'list', zone: NY, date: TODAY }))
const rowOf = (out: string, title: string) => out.split('<a ').find((a) => a.includes(`>${title}</b>`)) ?? ''

describe('Calendar List rows, approved r6 p. 1', () => {
  it('strikes a cancelled row through at full strength and still says Cancelled', () => {
    const row = rowOf(html([item('2026-12-05', { title: 'Cancelled clinic', status: { key: 'cancelled', label: 'Cancelled' }, pay: { key: 'paid', label: 'Paid' } })]), 'Cancelled clinic')
    expect(row).toMatch(/^[^>]*class="[^"]*\bline-through\b/)
    expect(row).not.toMatch(/^[^>]*class="[^"]*opacity-/)
    expect(row).toContain('>Cancelled</div>')
    expect(row).toContain('>Paid</span>')
  })

  it('does not strike or dim a live row', () => {
    const row = rowOf(html([item('2026-12-05', { title: 'Live lesson' })]), 'Live lesson')
    expect(row).not.toMatch(/^[^>]*class="[^"]*line-through/)
    expect(row).not.toMatch(/^[^>]*class="[^"]*opacity-/)
  })

  it('keeps Not paid and clash text in Ink, not alert red', () => {
    const out = html([item('2026-12-05', { title: 'Clash lesson', pay: { key: 'not_paid', label: 'Not paid' }, clash: 'Clashes with my Paid hitting, 11:30 AM' })])
    const row = rowOf(out, 'Clash lesson')
    expect(row).toContain('Not paid')
    expect(row).toContain('Clashes with my Paid hitting')
    expect(row).not.toContain('alert-red')
  })

  it('keeps the hairline under the last row of every section so the next date heading is separated', () => {
    const out = html([item('2026-12-05', { title: 'First' }), item('2026-12-05', { title: 'Second' }), item('2026-12-06', { title: 'Third' })])
    for (const title of ['First', 'Second', 'Third']) {
      const cls = /class="([^"]*)"/.exec(rowOf(out, title))![1].split(' ')
      expect(cls).toContain('border-b')
      expect(cls).not.toContain('last:border-b-0')
    }
  })

  it('draws date headings at the r6 section size and weight', () => {
    expect(html([item('2026-12-05')])).toMatch(/<h2 class="[^"]*text-\[0\.79rem\][^"]*font-\[670\]/)
  })

  it('keeps pending rows as dashed outlines and links every row to its detail', () => {
    const row = rowOf(html([item('2026-12-05', { title: 'Invite', status: { key: 'invited', label: 'Invite · waiting for me' } })]), 'Invite')
    expect(row).toContain('border-dashed')
    expect(row).toContain('href="/b/b')
    expect(row).toContain('Invite · waiting for me')
  })
})
