import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { ROSTER_STATUS_LABELS } from '@/lib/format'
import { gridFrom } from '@/lib/calendar-grid/read'
import { db } from '../helpers/db'
import { daysFromToday } from '../helpers/days'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { createBooking, addCourt, getCalendar, getCoachDays, getRoster } from '@/api/sdk.gen'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { default: CalendarPage } = await import('@/app/(app)/calendar/page')
const { CalendarGrid } = await import('@/components/calendar-grid/calendar-grid')
const { DayGrid } = await import('@/components/calendar-grid/day-grid')

beforeEach(resetDb)

const D = daysFromToday(3)
type Item = { id: string; who: string | null; statusLabel: string | null; alerts: string[]; notPaid: string | null; title: string }

async function coachWith(kind: 'private' | 'semi_private' | 'group', capacity: number) {
  const coach = await makeProvider('Alex Rivera')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  await as(coach)(addCourt, { body: { name: 'Acorn Park' } })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { kind, title: 'Open session', capacity, priceCents: 0, methods: [], startDate: D, startTime: '09:00', allowOverlap: true })
  const book = async (name: string) => {
    const who = await makeUser(name)
    const placed = await as(who)(createBooking, { body: { sessionId } })
    return { who, bookingId: placed.booking.id as string }
  }
  return { coach, sessionId, book }
}
const offer = (bookingId: string) => db.query(`UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '1 day' WHERE id = $1`, [bookingId])
const days = async (coach: Parameters<typeof as>[0]) => ((await as(coach)(getCoachDays, { query: { from: D, to: D } })) as unknown as { days: { items: Item[] }[] }).days[0].items
const seatState = async (sessionId: string) => JSON.stringify(await db.query(`SELECT status, payment_status, offer_expires_at IS NOT NULL AS has_offer FROM bookings WHERE session_id = $1 ORDER BY created_at, id`, [sessionId]))

describe('the coach Calendar tells an offered seat from a confirmed one', () => {
  it('the offered qualifier is the existing Spot offered label', () => {
    expect(COACH_CALENDAR_COPY.offeredWho).toBe('Spot offered')
    expect(COACH_CALENDAR_COPY.offeredWho).toBe(ROSTER_STATUS_LABELS.offered.label)
  })

  it('named row, offered only: the offered player is qualified, the row says Spot offered, nothing is called confirmed', async () => {
    const { coach, sessionId, book } = await coachWith('private', 1)
    const lee = await book('Lee Park')
    await offer(lee.bookingId)
    const before = await seatState(sessionId)
    const [item] = await days(coach)
    expect(item).toMatchObject({ who: 'Lee Park · Spot offered', statusLabel: 'Spot offered', alerts: [] })
    expect(await seatState(sessionId)).toBe(before)
  })

  it('named row, confirmed plus offered: only the offered name is qualified; the confirmed name is not; the row is not labelled offered', async () => {
    const { coach, book } = await coachWith('semi_private', 2)
    await book('Holder One')
    const lee = await book('Lee Park')
    await offer(lee.bookingId)
    const [item] = await days(coach)
    expect(item.who).toBe('Holder One, Lee Park · Spot offered')
    expect(item.statusLabel).toBeNull()
    expect(item.alerts).toEqual([])
  })

  it('group row, offered only: keeps the occupied count, no name, and a separate Spot offered qualifier', async () => {
    const { coach, book } = await coachWith('group', 8)
    const lee = await book('Lee Park')
    await offer(lee.bookingId)
    const [item] = await days(coach)
    expect(item.who).toBe('1 of 8')
    expect(item.alerts).toEqual(['Spot offered'])
    expect(item.statusLabel).toBe('Spot offered')
    expect(JSON.stringify(item)).not.toContain('Lee')
  })

  it('group row, confirmed plus two offers: count unchanged, one Spot offered qualifier (no plural copy), no row label, no names', async () => {
    const { coach, book } = await coachWith('group', 8)
    await book('Holder One')
    for (const name of ['Lee Park', 'Mia Kim']) await offer((await book(name)).bookingId)
    const [item] = await days(coach)
    expect(item.who).toBe('3 of 8')
    expect(item.alerts).toEqual(['Spot offered'])
    expect(item.statusLabel).toBeNull()
    expect(JSON.stringify(item)).not.toMatch(/Lee|Mia|Holder/)
  })

  it('controls: confirmed-only and invited rows are unchanged, and a waitlisted or requested player adds no offered qualifier', async () => {
    const confirmed = await coachWith('semi_private', 2)
    await confirmed.book('Holder One')
    expect((await days(confirmed.coach))[0]).toMatchObject({ who: 'Holder One', statusLabel: null, alerts: [] })
    await resetDb()
    const invited = await coachWith('private', 1)
    const guest = await invited.book('Guest Gale')
    await db.query(`UPDATE bookings SET status = 'invited' WHERE id = $1`, [guest.bookingId])
    expect((await days(invited.coach))[0]).toMatchObject({ who: 'Guest Gale · invited · not confirmed yet', statusLabel: null, alerts: [] })
    await resetDb()
    const others = await coachWith('group', 8)
    for (const status of ['waitlisted', 'requested']) {
      const p = await others.book(`Pat ${status}`)
      await db.query(`UPDATE bookings SET status = $2 WHERE id = $1`, [p.bookingId, status])
    }
    const [item] = await days(others.coach)
    expect(item.alerts).toEqual(['1 asking to join'])
    expect(item.statusLabel).toBeNull()
  })

  it('the offered player\'s own Calendar and the session roster are unchanged: Spot offered with its existing label', async () => {
    const { coach, sessionId, book } = await coachWith('group', 8)
    const lee = await book('Lee Park')
    await offer(lee.bookingId)
    const roster = (await as(coach)(getRoster, { path: { sessionId: sessionId } })).items
    expect(roster.map((r) => [r.playerName, r.status])).toEqual([['Lee Park', 'offered']])
    expect(ROSTER_STATUS_LABELS[roster[0].status].label).toBe('Spot offered')
    const mine = (await as(lee.who)(getCalendar, { query: { from: D, to: D } })) as unknown as { items: { status: { key: string } | null }[] }
    expect(mine.items.map((i) => i.status?.key)).toEqual(['offered'])
  })
})

describe('what the default-on grid and the session detail actually show', () => {
  it('the grid card names who with the offered qualifier; the session detail row is where Spot offered is visible', async () => {
    const { coach, book } = await coachWith('private', 1)
    const lee = await book('Lee Park')
    await offer(lee.bookingId)
    const s = await webSession(coach.userId)
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
    const shell = (await CalendarPage({ searchParams: Promise.resolve({ view: 'day', date: D }) })) as ReactElement<Record<string, unknown>>
    const tree = typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell
    const find = (node: unknown, out: ReactElement[] = []): ReactElement[] => {
      if (Array.isArray(node)) node.forEach((n) => find(n, out))
      else if (node && typeof node === 'object' && 'props' in (node as object)) {
        const el = node as ReactElement<{ children?: unknown }>
        if (el.type === CalendarGrid) out.push(el)
        find(el.props?.children, out)
      }
      return out
    }
    const [grid] = find(tree)
    const props = grid.props as unknown as { read: Parameters<typeof gridFrom>[0]['read']; sources: Parameters<typeof gridFrom>[0]['days']; dates: string[] }
    expect(props.sources[0].items.map((i) => i.statusLabel)).toEqual(['Spot offered'])
    const result = gridFrom({ read: props.read, days: props.sources, dates: props.dates })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const html = renderToStaticMarkup(DayGrid({ model: result.days[0].model }))
    const visible = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
    expect(visible).toContain('Open session')
    expect(visible).toContain('Lee Park · Spot offered')
    expect(html).toMatch(/aria-label="Open session · Lee Park · Spot offered ·/)
    expect(html.match(/aria-label="[^"]*Spot offered[^"]*"/g)!.every((label) => label.split('Spot offered').length === 2)).toBe(true)
  })
})
