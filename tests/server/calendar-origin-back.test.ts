import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { addDays } from '@/lib/time'
import { daysFromToday } from '../helpers/days'
import { TIME_ZONE_COOKIE } from '@/lib/time-zone-cookie'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { addJunior, createBooking, updatePayMethods, createEvent, getHostedEvent, publishEvent, registerForEvent } from '@/api/sdk.gen'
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
const { default: BookingPage } = await import('@/app/(public)/b/[id]/page')
const { BookingDetails } = await import('@/app/(public)/b/[id]/booking-details')
const { default: RegistrationPage } = await import('@/app/(app)/r/[id]/page')
const { CalendarContent } = await import('@/components/calendar-list/calendar-content')
const { BackLink } = await import('@/components/back-to-me')

beforeEach(resetDb)

const D = daysFromToday(3)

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
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}; ${TIME_ZONE_COOKIE}=America/Los_Angeles` })
}
async function calendar(userId: string, params: Record<string, string>) {
  await sign(userId)
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
}
async function detail(page: (props: never) => Promise<unknown>, userId: string, id: string, search: Record<string, string>) {
  await sign(userId)
  const tree = (await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) } as never)) as ReactElement
  const [details] = findDeep(tree, BookingDetails)
  if (!details) return tree
  return (await BookingDetails(details.props as never)) as ReactElement
}
const backOf = (tree: unknown) => (findDeep(tree, BackLink)[0].props as unknown as { href: string; label: string })

async function coachWithVenmoLesson() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: D })
  return { coach, sessionId }
}

describe('opening a booking from the Calendar and going Back', () => {
  it('carries the Calendar view, date and filter on agenda links, and the Calendar page no longer shows To do cards', async () => {
    const { sessionId } = await coachWithVenmoLesson()
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)(createBooking, { body: { sessionId, method: 'venmo' } })
    const origin = encodeURIComponent(`/calendar?view=day&date=${D}`)
    const day = await calendar(maya.userId, { view: 'day', date: D, who: 'teach' })
    const [content] = findDeep(day, CalendarContent)
    const items = (content.props as unknown as { scope: { items: { path: string }[] } }).scope.items
    expect(items.map((i) => i.path)).toEqual([expect.stringContaining(`from=${origin}`)])
    expect(items[0].path.startsWith(`/b/${booking.id}`)).toBe(true)
    expect(JSON.stringify(items)).not.toContain('who=')
  })

  it('never puts a URL who, such as a managed child id, into a player’s links', async () => {
    const { coach } = await coachWithVenmoLesson()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'all', capacity: 4, priceCents: 2500, methods: ['venmo'], repeatWeekdays: null, startDate: D, startTime: '17:30' })
    const dave = await makeUser('Dave Kim')
    const mia = (await as(dave)(addJunior, { body: { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } }))!.id
    await as(dave)(createBooking, { body: { sessionId, playerIds: [mia], method: 'venmo' } })
    const day = await calendar(dave.userId, { view: 'day', date: D, who: mia })
    const [content] = findDeep(day, CalendarContent)
    const text = JSON.stringify((content.props as unknown as { scope: unknown }).scope)
    expect(text).not.toContain(mia)
    expect(text).toContain('from=%2Fcalendar%3Fview%3Dday%26date%3D' + D)
  })

  it('goes Back to the same Calendar view, date and filter from the booking page, and stays Money for a Money-origin or no origin', async () => {
    const { sessionId } = await coachWithVenmoLesson()
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)(createBooking, { body: { sessionId, method: 'venmo' } })
    const from = `/calendar?view=week&date=${D}&who=teach`
    expect(backOf(await detail(BookingPage, maya.userId, booking.id, { from }))).toEqual({ href: from, label: 'Calendar' })
    expect(backOf(await detail(BookingPage, maya.userId, booking.id, { from: `${from}&evil=1&next=https%3A%2F%2Fx.example` }))).toEqual({ href: from, label: 'Calendar' })
    expect(backOf(await detail(BookingPage, maya.userId, booking.id, { from: `/calendar?view=bogus&date=2026-99-99` }))).toEqual({ href: '/calendar', label: 'Calendar' })
    expect(backOf(await detail(BookingPage, maya.userId, booking.id, {}))).toEqual({ href: '/money', label: 'Money' })
    expect(backOf(await detail(BookingPage, maya.userId, booking.id, { from: '/money' }))).toEqual({ href: '/money', label: 'Money' })
    expect(backOf(await detail(BookingPage, maya.userId, booking.id, { from: '//evil.example/calendar' }))).toEqual({ href: '/money', label: 'Money' })
  })
})

describe('opening a camp registration from the Calendar and going Back', () => {
  it('goes Back to the Calendar view and date from the registration page, to the chat it was opened from, and stays Money without an origin', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
    const startDate = daysFromToday(10)
    const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park',
      kind: 'camp', title: 'Winter Camp', audience: 'all', methods: ['venmo'], capacity: 10,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }],
    } })
    await as(coach)(publishEvent, { path: { eventId: made.event.id } })
    const optionId = (await as(coach)(getHostedEvent, { path: { eventId: made.event.id } })).options[0].id
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)(registerForEvent, { path: { eventId: made.event.id }, body: { photoConsent: true, method: 'venmo', entries: [{ playerId: maya.playerId, optionId }] } })
    const id = signed.registrations[0].id
    const from = `/calendar?view=month&date=${startDate}`
    expect(backOf(await detail(RegistrationPage, maya.userId, id, { from }))).toEqual({ href: from, label: 'Calendar' })
    expect(backOf(await detail(RegistrationPage, maya.userId, id, { from: `${from}&evil=1` }))).toEqual({ href: from, label: 'Calendar' })
    expect(backOf(await detail(RegistrationPage, maya.userId, id, {}))).toEqual({ href: '/money', label: 'Money' })
    expect(backOf(await detail(RegistrationPage, maya.userId, id, { from: '/money' }))).toEqual({ href: '/money', label: 'Money' })
    expect(backOf(await detail(RegistrationPage, maya.userId, id, { from: '/messages/thr_1' }))).toEqual({ href: '/messages/thr_1', label: 'Chat' })
    for (const other of ['/messages', '/people/ply_1?x=1', '/lessons?type=group', '/calendar/courts?view=day', '/calendar/gap', '//evil.example/calendar', 'https://evil.example/calendar', '/calendarx', 'javascript:alert(1)', '/find?q=%3Cscript%3E', '']) {
      expect(backOf(await detail(RegistrationPage, maya.userId, id, { from: other })), other).toEqual({ href: '/money', label: 'Money' })
    }
    expect(backOf(await detail(RegistrationPage, maya.userId, id, { from: `/calendar?${'a=1&'.repeat(200)}evil=1` }))).toEqual({ href: '/calendar', label: 'Calendar' })
    expect(backOf(await detail(RegistrationPage, maya.userId, id, { from: '/calendar?view=day&date=2026-02-31' }))).toEqual({ href: '/calendar?view=day', label: 'Calendar' })
    const agenda = await calendar(maya.userId, { view: 'list' })
    const [content] = findDeep(agenda, CalendarContent)
    const paths = (content.props as unknown as { scope: { items: { path: string }[] } }).scope.items.map((i) => i.path)
    expect(paths.length).toBeGreaterThan(0)
    expect(paths.every((p) => p.startsWith(`/r/${id}`) && p.includes('from=%2Fcalendar%3Fview%3Dlist'))).toBe(true)
  })
})
