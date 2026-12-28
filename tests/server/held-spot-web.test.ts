import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { cancelBooking, cancelRegistration, createBooking, createEvent, publishEvent, registerForEvent, search, updatePayMethods } from '@/api/sdk.gen'
import { formatHeldUntil } from '@/lib/format'
import { sessionRow } from '@/lib/find-r4'
import { db, resetDb } from '../helpers/db'
import { inDays, makeSeries, makeUser, type Actor } from '../helpers/factories'
import { world } from '../helpers/guardian-world'
import { as } from '../helpers/run'
import { webSession } from '../helpers/web'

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
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { ProviderView } = await import('@/app/(public)/p/[slug]/provider-view')
const { default: ClassPage } = await import('@/app/(public)/s/[id]/page')
const { default: SeriesPage } = await import('@/app/(public)/series/[id]/page')

beforeEach(resetDb)

async function seen(person: Actor, page: () => Promise<unknown>): Promise<string> {
  const s = await webSession(person.userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${s.cookieName}=${s.cookie}` })
  return renderToStaticMarkup((await page()) as ReactElement).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
}

async function everywhere(person: Actor, at: { slug: string; sessionId: string; offeringId: string }, childIds: string[] = []) {
  const card = (await as(person)(search, {})).sessions.find((c) => c.target.id === at.sessionId)!
  return {
    play: sessionRow(card, childIds).status,
    coach: await seen(person, () => ProviderView({ slug: at.slug, invite: null })),
    series: await seen(person, () => SeriesPage({ params: Promise.resolve({ id: at.offeringId }) })),
    page: await seen(person, () => ClassPage({ params: Promise.resolve({ id: at.sessionId }), searchParams: Promise.resolve({}) })),
  }
}

it('says in Play, on the coach’s page, the series and the class that a spot opened, for whom and until when', async () => {
  const { coach, slug, guardian, kid } = await world()
  const day = inDays(4)
  const weekly = { startDate: day, endDate: inDays(12), repeatWeekdays: [new Date(`${day}T00:00:00Z`).getUTCDay()] }
  const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 1, priceCents: 0, methods: [], allowOverlap: true, ...weekly })
  const [maya, dave, noah] = [await makeUser('Maya Chen'), await makeUser('Sam Park'), await kid('Noah Kim')]
  const at = { slug, sessionId, offeringId: offering.id }
  const { booking } = await as(maya)(createBooking, { body: { sessionId } })
  await as(guardian)(createBooking, { body: { sessionId, playerIds: [noah] } })
  await as(dave)(createBooking, { body: { sessionId } })

  const waiting = await everywhere(guardian, at, [noah])
  expect(waiting.play).toBe('Full')
  expect(waiting.coach).toContain('|On the waitlist · Free per player|')
  expect(waiting.coach).toContain('|You’re on the waitlist|')

  await as(maya)(cancelBooking, { path: { bookingId: booking.id }, body: {} })
  const until = async () => formatHeldUntil((await db.query<{ at: Date }>(`SELECT offer_expires_at AS at FROM bookings WHERE session_id = $1 AND status = 'offered'`, [sessionId]))[0].at, 'America/Los_Angeles')
  const child = await everywhere(guardian, at, [noah])
  expect(child.play).toBe('A spot opened for Noah')
  expect(child.coach).toContain('|A spot opened for Noah · Free per player|')
  expect(child.coach).toContain('|A spot opened for Noah|')
  expect(child.series).toContain('|A spot opened|')
  expect(child.page).toContain('|A spot opened for Noah|')
  expect(child.page).toContain(`|Noah · A spot opened · held until ${await until()}|`)

  const other = await everywhere(dave, at)
  expect(other.play).toBe('On the waitlist · #1')
  expect(Object.values(other).join()).not.toContain('A spot opened')

  await db.query(`UPDATE bookings SET status = CASE WHEN player_id = $2 THEN 'declined' ELSE 'offered' END, offer_expires_at = now() + interval '3 hours', waitlisted_at = NULL WHERE session_id = $1 AND status IN ('offered','waitlisted')`, [sessionId, noah])
  const self = await everywhere(dave, at)
  expect(self.play).toBe('A spot opened for you')
  expect(self.coach).toContain('|A spot opened for you · Free per player|')
  expect(self.page).toContain('|A spot opened for you|')
  expect(self.page).toContain(`|Sam · A spot opened · held until ${await until()}|`)
})

it('says the same for a camp in Play and on the coach’s page', async () => {
  const { coach, slug, guardian, kid } = await world()
  await as(coach)(updatePayMethods, { body: { venmoHandle: 'coach-pay' } })
  const { event, options: [option] } = await as(coach)(createEvent, { body: {
    kind: 'camp', title: 'Winter Camp', audience: 'all', capacity: 1, locationName: 'Rally Park', methods: ['venmo'], options: [{ label: 'Whole camp', priceCents: 30000 }],
    schedule: { startDate: inDays(5), endDate: inDays(6), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 2, lateRefundPct: 0 },
  } })
  await as(coach)(publishEvent, { path: { eventId: event.id } })
  const [maya, noah] = [await makeUser('Maya Chen'), await kid('Noah Kim')]
  const signUp = (person: Actor, playerId: string) => as(person)(registerForEvent, { path: { eventId: event.id }, body: { optionId: option.id, playerId, photoConsent: true, method: 'venmo' } })
  const { registrations: [first] } = await signUp(maya, maya.playerId)
  await signUp(guardian, noah)
  const row = async (person: Actor, childIds: string[]) => sessionRow((await as(person)(search, {})).sessions.find((c) => c.target.id === event.id)!, childIds).status
  const page = async (person: Actor) => seen(person, () => ProviderView({ slug, invite: null }))
  expect(await row(guardian, [noah])).toBe('Full')
  expect(await page(guardian)).toContain('|from $300 · Full · waitlist|')
  await as(maya)(cancelRegistration, { path: { registrationId: first.id }, body: {} })
  expect(await row(guardian, [noah])).toBe('A spot opened for Noah')
  expect(await page(guardian)).toContain('|A spot opened for Noah · from $300|')
  expect(await page(maya)).toContain('|from $300 · Full · waitlist|')
})
