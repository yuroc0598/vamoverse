import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db } from '../helpers/db'
import { addDays } from '@/lib/time'
import { daysFromToday } from '../helpers/days'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, updatePayMethods, createEvent, getHostedEvent, listLedger, publishEvent, registerForEvent } from '@/api/sdk.gen'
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
const { default: MoneyPage } = await import('@/app/(app)/money/page')
const { default: EventPage } = await import('@/app/(app)/events/[id]/page')
const { default: SessionPage } = await import('@/app/(app)/sessions/[id]/page')
const { SessionManageBody } = await import('@/app/(app)/sessions/[id]/session-body')
const { default: BookingPage } = await import('@/app/(public)/b/[id]/page')
const { BookingDetails } = await import('@/app/(public)/b/[id]/booking-details')
const { default: RegistrationPage } = await import('@/app/(app)/r/[id]/page')
const { MoneyLedgerRowView } = await import('@/app/(app)/money/money-ledger-row')
const { MoneyLedgerScreen } = await import('@/app/(app)/money/money-ledger-screen')
const { CalendarContent } = await import('@/components/calendar-list/calendar-content')
const { BackLink } = await import('@/components/back-to-me')

beforeEach(resetDb)

type Node = ReactElement<{ children?: unknown }>
function findDeep(node: unknown, type: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => findDeep(n, type, out))
  else if (node && typeof node === 'object' && !(node instanceof Date) && !('props' in (node as object))) Object.values(node as object).forEach((v) => findDeep(v, type, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (el.type === type) out.push(el)
    Object.values((el.props ?? {}) as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, type, out) })
  }
  return out
}
const sign = async (userId: string) => {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
}
async function detail(page: (props: never) => Promise<unknown>, userId: string, id: string, search: Record<string, string>) {
  await sign(userId)
  const tree = (await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) } as never)) as ReactElement
  const [details] = findDeep(tree, BookingDetails)
  if (!details) return tree
  return (await BookingDetails(details.props as never)) as ReactElement
}
async function calendar(userId: string, params: Record<string, string>) {
  await sign(userId)
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
}
const backOf = (tree: unknown) => {
  const direct = findDeep(tree, BackLink)[0]
  const el = direct ?? (() => {
    const body = findDeep(tree, SessionManageBody)[0]
    const rendered = (body.type as (props: unknown) => unknown)(body.props)
    return findDeep(rendered, BackLink)[0]
  })()
  const { href, label } = el.props as unknown as { href: string; label: string }
  return { href, label }
}
const scopePaths = (tree: unknown) => (findDeep(tree, CalendarContent)[0].props as unknown as { scope: { items: { path: string }[] } }).scope.items.map((i) => i.path)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
  const startDate = daysFromToday(10)
  const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park',
    kind: 'camp', title: 'Junior Camp', audience: 'all', methods: ['venmo'], capacity: 10,
    schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }],
  } })
  await as(coach)(publishEvent, { path: { eventId: made.event.id } })
  const eventId = made.event.id as string
  const optionId = (await as(coach)(getHostedEvent, { path: { eventId: eventId } })).options[0].id
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
  const maya = await makeUser('Maya Chen')
  const signed = await as(maya)(registerForEvent, { path: { eventId: eventId }, body: { photoConsent: true, method: 'venmo', entries: [{ playerId: maya.playerId, optionId }] } })
  const { booking } = await as(maya)(createBooking, { body: { sessionId, method: 'venmo' } })
  return { coach, maya, eventId, sessionId, registrationId: signed.registrations[0].id as string, bookingId: booking.id as string, startDate }
}

const MONEY = { href: '/money?view=completed', label: 'Money' }

describe('Money rows carry the Money view into each detail they open', () => {
  it('links the real coach destinations (camp and lesson) and the payer’s booking and registration with the originating segment, and keeps the old plain link without one', async () => {
    const w = await world()
    const coachRows = (await as(w.coach)(listLedger, { query: { timezone: 'America/Los_Angeles', before: undefined } })).pending
    const paths = new Set(coachRows.flatMap((r) => (r.destination ? [r.destination.path] : [])))
    const [day] = await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [w.eventId])
    expect([...paths].some((p) => p === `/events/${w.eventId}/days/${day.id}`)).toBe(true)
    expect([...paths].some((p) => p === `/sessions/${w.sessionId}`)).toBe(true)
    const mayaRows = (await as(w.maya)(listLedger, { query: { timezone: 'America/Los_Angeles', before: undefined } })).pending
    const mayaPaths = mayaRows.flatMap((r) => (r.destination ? [r.destination.path] : []))
    expect(mayaPaths).toContain(`/b/${w.bookingId}`)
    expect(mayaPaths).toContain(`/r/${w.registrationId}`)
    const view = (row: (typeof coachRows)[number], origin?: string) => renderToStaticMarkup(createElement(MoneyLedgerRowView, { row: { ...row, personFull: row.person, at: new Date(row.at).toISOString(), lessonsLeft: null, useBy: null, chargeAt: null, forText: null, actions: [] }, isPending: true, reload: vi.fn(), ...(origin ? { origin } : {}) }))
    for (const row of [...coachRows, ...mayaRows].filter((r) => r.destination)) {
      const path = row.kind === 'booking' || row.kind === 'registration' ? `/money/payment/${row.kind}/${row.ref}` : row.destination!.path
      expect(view(row, '/money?view=pending')).toContain(`href="${path}?from=%2Fmoney%3Fview%3Dpending"`)
      expect(view(row, '/money?view=completed')).toContain(`href="${path}?from=%2Fmoney%3Fview%3Dcompleted"`)
      expect(view(row)).toContain(`href="${path}"`)
      expect(view(row)).not.toContain('from=')
    }
  })

  it('opens the Money page on the segment the caller left, and on the old default for anything else', async () => {
    const w = await world()
    await sign(w.coach.userId)
    const screenOf = async (view?: string) => {
      const tree = (await MoneyPage({ searchParams: Promise.resolve(view === undefined ? {} : { view }) })) as ReactElement
      return findDeep(tree, MoneyLedgerScreen)[0].props as unknown as { initialView: string | null }
    }
    expect((await screenOf('completed')).initialView).toBe('completed')
    expect((await screenOf('pending')).initialView).toBe('pending')
    for (const bad of [undefined, 'bogus', '', 'Completed']) expect((await screenOf(bad)).initialView, String(bad)).toBeNull()
  })
})

describe('the camp page Back goes to the caller, not Lessons', () => {
  it('returns to the rebuilt Money view or the rebuilt Calendar view, keeps the Lessons filters Back, and keeps the old Lessons fallback', async () => {
    const w = await world()
    const back = async (search: Record<string, string>) => backOf(await detail(EventPage, w.coach.userId, w.eventId, search))
    expect(await back({ from: '/money?view=completed&junk=1' })).toEqual(MONEY)
    expect(await back({ from: '/money?view=pending' })).toEqual({ href: '/money?view=pending', label: 'Money' })
    expect(await back({ from: '/money' })).toEqual({ href: '/money', label: 'Money' })
    expect(await back({ from: `/calendar?view=list&evil=1` })).toEqual({ href: '/calendar?view=list', label: 'Calendar' })
    expect(await back({ from: '/lessons?type=camps&year=2025' })).toEqual({ href: '/lessons?type=camps&year=2025', label: 'Lessons' })
    expect(await back({ from: '/messages/thr_1#msg-msg_1' })).toEqual({ href: '/messages/thr_1#msg-msg_1', label: 'Chat' })
    expect(await back({})).toEqual({ href: '/lessons', label: 'Lessons' })
    for (const bad of ['//evil.example/money', 'https://evil.example', 'javascript:alert(1)', '/moneyx', '/nowhere/thr_1', '/messagesx', '']) {
      expect(await back({ from: bad }), bad).toEqual({ href: '/lessons', label: 'Lessons' })
    }
  })
})

describe('the lesson page Back goes to the caller', () => {
  it('returns to the rebuilt Money view or the rebuilt Calendar List, and keeps the Calendar fallback for no origin and for an unsafe one', async () => {
    const w = await world()
    const back = async (search: Record<string, string>) => backOf(await detail(SessionPage, w.coach.userId, w.sessionId, search))
    expect(await back({ from: '/money?view=completed&junk=1' })).toEqual(MONEY)
    expect(await back({ from: '/calendar?view=list&evil=1' })).toEqual({ href: '/calendar?view=list', label: 'Calendar' })
    expect(await back({})).toEqual({ href: '/calendar', label: 'Calendar' })
    for (const bad of ['//evil.example/money', 'https://evil.example', 'javascript:alert(1)', '']) {
      expect(await back({ from: bad }), bad).toEqual({ href: '/calendar', label: 'Calendar' })
    }
  })
})

describe('the payer’s booking and registration pages keep the Money view, and still default to Money', () => {
  it('rebuilds a Money origin, drops everything else on it, and never follows an unsafe one', async () => {
    const w = await world()
    for (const [page, id] of [[BookingPage, w.bookingId], [RegistrationPage, w.registrationId]] as const) {
      const back = async (search: Record<string, string>) => backOf(await detail(page, w.maya.userId, id, search))
      expect(await back({ from: '/money?view=completed&junk=1' })).toEqual(MONEY)
      expect(await back({ from: '/money?view=pending' })).toEqual({ href: '/money?view=pending', label: 'Money' })
      expect(await back({})).toEqual({ href: '/money', label: 'Money' })
      expect(await back({ from: '/money' })).toEqual({ href: '/money', label: 'Money' })
      expect(await back({ from: '//evil.example/money' })).toEqual({ href: '/money', label: 'Money' })
      expect(await back({ from: `/calendar?view=week&date=${w.startDate}` })).toEqual({ href: `/calendar?view=week&date=${w.startDate}`, label: 'Calendar' })
    }
  })
})

describe('Calendar List carries its view into session and camp details, and nothing else changes', () => {
  it('adds the List origin to the coach’s lesson and camp links, and the Month origin in the Month view', async () => {
    const w = await world()
    const list = scopePaths(await calendar(w.coach.userId, { view: 'list' }))
    const lesson = list.find((p) => p.startsWith(`/sessions/${w.sessionId}`))
    const camp = list.find((p) => p.startsWith(`/events/${w.eventId}`))
    expect(lesson).toBeDefined()
    expect(camp).toBeDefined()
    expect(lesson!.includes('from=%2Fcalendar')).toBe(true)
    expect(camp!.includes('from=%2Fcalendar')).toBe(true)
    expect(lesson!.split('?')[0]).toBe(`/sessions/${w.sessionId}`)
    const month = scopePaths(await calendar(w.coach.userId, { view: 'month', date: w.startDate }))
    expect(month.some((p) => p.startsWith('/sessions/') || p.startsWith('/events/'))).toBe(true)
    expect(month.filter((p) => p.startsWith('/sessions/') || p.startsWith('/events/')).every((p) => p.includes('from=%2Fcalendar%3Fview%3Dmonth'))).toBe(true)
  })

  it('goes Back from that lesson and camp to the same Calendar List', async () => {
    const w = await world()
    const list = scopePaths(await calendar(w.coach.userId, { view: 'list' }))
    const origin = new URLSearchParams(list.find((p) => p.startsWith(`/sessions/${w.sessionId}`))!.split('?')[1]).get('from')!
    expect(origin.startsWith('/calendar')).toBe(true)
    expect(backOf(await detail(SessionPage, w.coach.userId, w.sessionId, { from: origin })).label).toBe('Calendar')
    expect(backOf(await detail(SessionPage, w.coach.userId, w.sessionId, { from: origin })).href.startsWith('/calendar')).toBe(true)
    expect(backOf(await detail(EventPage, w.coach.userId, w.eventId, { from: origin })).href.startsWith('/calendar')).toBe(true)
    expect(backOf(await detail(EventPage, w.coach.userId, w.eventId, { from: origin })).label).toBe('Calendar')
  })
})
