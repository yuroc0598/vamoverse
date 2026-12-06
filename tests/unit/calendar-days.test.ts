import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import { dayModelOf, itemLikeOf, toneFor, weekDatesOf, weekRangeOf, weekStartOf } from '@/lib/calendar-days'
import type { CalendarScope, ScopeItem } from '@/lib/calendar-scope'

const NY = 'America/New_York'
const TODAY = '2026-12-04'

let n = 0
const item = (date: string, startsAt: string, endsAt: string, over: Partial<ScopeItem> = {}): ScopeItem => ({
  id: `i${++n}`, kind: 'lesson', date, startsAt, endsAt, title: 'Private lesson', place: 'Fremont Tennis Center', who: 'Alex Rivera', zoneNote: null, pay: null, status: null, clash: null,
  path: `/b/${n}`, whose: { key: 'me', label: 'I play', color: 1 }, ...over,
})

const scope = (items: ScopeItem[], over: Partial<CalendarScope> = {}): CalendarScope => ({ today: TODAY, signature: 'm|', chips: [], items, empty: null, ...over })
const html = (s: CalendarScope, mode: 'day' | 'week', date: string, zone = NY) => renderToStaticMarkup(createElement(CalendarContent, { scope: s, mode, zone, date }))

describe('week arithmetic', () => {
  it('starts the week on Sunday, across a year end and on a Sunday itself', () => {
    expect(weekStartOf('2026-12-04')).toBe('2026-11-29')
    expect(weekStartOf('2026-11-29')).toBe('2026-11-29')
    expect(weekDatesOf('2027-01-01')).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
  })
})

describe('the read-only day model', () => {
  it('places an item by its wall-clock minutes in the viewer’s zone and links it to its trusted page', () => {
    const a = item('2026-12-06', '2026-12-06T22:00:00Z', '2026-12-06T23:00:00Z')
    const model = dayModelOf('2026-12-06', NY, [a])
    expect(model.status).toBe('ok')
    expect(model.availability.status).toBe('unknown')
    expect(model.items).toHaveLength(1)
    expect(model.items[0]).toMatchObject({ id: a.id, startMin: 17 * 60, endMin: 18 * 60, href: a.path, kind: 'lesson', cancelled: false, pass: null })
  })

  it('keeps the exact fold: the repeated hour on a 25-hour day gives each pass its own place', () => {
    const first = item('2026-11-01', '2026-11-01T05:30:00Z', '2026-11-01T06:00:00Z')
    const second = item('2026-11-01', '2026-11-01T06:30:00Z', '2026-11-01T07:00:00Z')
    const model = dayModelOf('2026-11-01', NY, [first, second])
    expect(model.status).toBe('ok')
    expect(model.frame.lengthMin).toBe(25 * 60)
    expect(model.items.map((i) => [i.startMin, i.pass])).toEqual([[90, 1], [150, 2]])
  })

  it('maps kinds, cancelled and status text, and drops an item that is outside the day', () => {
    const cancelled = item('2026-12-06', '2026-12-06T20:00:00Z', '2026-12-06T21:00:00Z', { status: { key: 'cancelled', label: 'Cancelled' } })
    const held = item('2026-12-06', '2026-12-06T22:00:00Z', '2026-12-06T23:00:00Z', { kind: 'group', status: { key: 'held', label: 'Held until 5 PM' } })
    const other = item('2026-12-07', '2026-12-07T22:00:00Z', '2026-12-07T23:00:00Z', { kind: 'camp' })
    expect(itemLikeOf(cancelled)).toMatchObject({ cancelled: true, statusLabel: null })
    expect(itemLikeOf(held)).toMatchObject({ kind: 'group_lesson', cancelled: false, statusLabel: 'Held until 5 PM' })
    expect(itemLikeOf(other).kind).toBe('camp')
    const model = dayModelOf('2026-12-06', NY, [cancelled, held, other])
    expect(model.status).toBe('ok')
    expect(model.items.map((i) => i.id).sort()).toEqual([cancelled.id, held.id].sort())
    expect(model.outsideBy.items).toBe(0)
    const spanning = item('2026-12-06', '2026-12-07T04:30:00Z', '2026-12-07T05:30:00Z')
    expect(dayModelOf('2026-12-07', NY, [spanning]).items).toHaveLength(1)
    expect(dayModelOf('2026-12-06', NY, [spanning]).items).toHaveLength(1)
  })

  it('tones by whose colour, dashed for the waiting states, and leaves unknown ids to the default', () => {
    const mine = item('2026-12-06', '2026-12-06T22:00:00Z', '2026-12-06T23:00:00Z')
    const kid = item('2026-12-06', '2026-12-06T23:00:00Z', '2026-12-07T00:00:00Z', { whose: { key: 'kid0', label: 'Mia', color: 2 } })
    const waiting = item('2026-12-06', '2026-12-06T20:00:00Z', '2026-12-06T21:00:00Z', { status: { key: 'waitlisted', label: 'Waitlist' } })
    const tone = toneFor([mine, kid, waiting])
    const model = dayModelOf('2026-12-06', NY, [mine, kid, waiting])
    const by = (id: string) => tone(model.items.find((i) => i.id === id)!)
    expect(by(mine.id)).toContain('#dbe8fb')
    expect(by(kid.id)).toContain('#efe1fb')
    expect(by(waiting.id)).toContain('border-dashed')
    expect(tone({ ...model.items[0], id: 'unknown' })).toBeNull()
  })

  it('takes the visible hours of a week from its busiest days, or none when nothing is usable', () => {
    const early = item('2026-12-06', '2026-12-06T12:00:00Z', '2026-12-06T13:00:00Z')
    const late = item('2026-12-08', '2026-12-09T02:00:00Z', '2026-12-09T03:30:00Z')
    const models = weekDatesOf('2026-12-06').map((d) => dayModelOf(d, NY, [early, late].filter((i) => i.date === d)))
    const range = weekRangeOf(models)!
    expect(range.fromMin).toBeLessThanOrEqual(7 * 60 - 0)
    expect(range.toMin).toBeGreaterThanOrEqual(22 * 60)
    expect(weekRangeOf([])).toBeNull()
  })
})

describe('day and week rendering', () => {
  const a = item('2026-12-06', '2026-12-06T22:00:00Z', '2026-12-06T23:00:00Z', { title: 'Adult Clinic' })

  it('renders the Day view: the week strip with the chosen day marked, the date row, and the grid with the trusted link', () => {
    const out = html(scope([a]), 'day', '2026-12-06')
    for (const d of ['2026-12-06', '2026-12-07', '2026-12-12']) expect(out).toContain(`data-date="${d}"`)
    expect(out).not.toContain('data-date="2026-12-13"')
    expect(out.match(/aria-current="date"/g)).toHaveLength(1)
    expect(out).toContain('Sun, Dec 6')
    expect(out).toContain('href="/calendar?view=day&amp;date=2026-12-05"')
    expect(out).toContain('href="/calendar?view=day&amp;date=2026-12-07"')
    expect(out).toContain('href="/calendar?view=day&amp;date=2026-11-29"')
    expect(out).toContain('href="/calendar?view=day&amp;date=2026-12-13"')
    expect(out).toContain('data-day="2026-12-06"')
    expect(out).toContain('Adult Clinic')
    expect(out).toContain('href="/b/')
    expect(out).toContain('bg-[#dbe8fb]')
    expect(out).not.toContain('who=')
  })

  it('says Nothing on this day for an empty day, and the server’s own words when there is nothing at all', () => {
    expect(html(scope([a]), 'day', '2026-12-08')).toContain('Nothing on this day.')
    const none = html(scope([], { empty: { text: 'Nothing booked yet.', action: { label: 'Find a coach', path: '/find' } } }), 'day', '2026-12-06')
    expect(none).toContain('Nothing booked yet.')
    expect(none).toContain('href="/find"')
    expect(none).not.toContain('data-day=')
  })

  it('renders the Week view: seven day columns that open their Day, the hour gutter, the items, and the week arrows', () => {
    const out = html(scope([a]), 'week', '2026-12-06')
    for (const d of ['2026-12-06', '2026-12-07', '2026-12-12']) expect(out).toContain(`href="/calendar?view=day&amp;date=${d}"`)
    expect(out).toContain('Nov 29 – Dec 5'.replace('Nov 29 – Dec 5', 'Dec 6 – Dec 12'))
    expect(out).toContain('href="/calendar?view=week&amp;date=2026-11-29"')
    expect(out).toContain('href="/calendar?view=week&amp;date=2026-12-13"')
    expect(out.match(/data-day="/g)!.length).toBe(7)
    expect(out).toContain('Adult Clinic')
    expect(out).toContain('5 PM')
  })

  it('says Nothing this week and still draws the seven headers when the week is empty', () => {
    const out = html(scope([]), 'week', '2026-12-06')
    expect(out).toContain('Nothing this week.')
    expect((out.match(/data-date="/g) ?? []).length).toBe(7)
  })

  it('disables the arrows outside the 366-day range', () => {
    const edge = html(scope([]), 'day', '2025-12-03')
    expect(edge).not.toContain('aria-label="Earlier"')
    expect(edge).not.toContain('aria-label="Earlier week"')
    expect(edge).toContain('aria-label="Later"')
    expect(edge).toContain('href="/calendar?view=day&amp;date=2025-12-04"')
  })
})

describe('the view tabs and the To do actions', () => {
  it('stretches the light tabs across the row only when asked, keeping the underline style', async () => {
    const { Segments } = await import('@/components/calendar-card')
    const options = [{ href: '/calendar?view=list', label: 'List', active: true }, { href: '/calendar?view=day', label: 'Day', active: false }]
    const full = renderToStaticMarkup(createElement(Segments, { options, light: true, full: true }))
    const plain = renderToStaticMarkup(createElement(Segments, { options, light: true }))
    expect(full).toContain('flex w-full')
    expect(full.match(/flex-1 justify-center/g)).toHaveLength(2)
    expect(plain).toContain('inline-flex')
    expect(plain).not.toContain('flex-1')
    expect(full).toContain('border-b-2')
  })
})
