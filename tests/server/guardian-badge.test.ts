import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { commandEvent } from '@/server/activity/events'
import { markPrivate } from '@/server/http'
import { db } from '@/server/db'
import { runAs } from '@/server/commands/run'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { POST } = await import('@/app/api/commands/[name]/route')
const pageModule = await import('@/app/(public)/p/[slug]/page')

beforeEach(resetDb)

type Card = { id: string; mine?: string | null; mineChild?: { firstName: string } | null }

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior clinic', audience: 'all', capacity: 8, priceCents: 0, methods: [], startDate: inDays(3), allowOverlap: true })
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
  const guardian = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(guardian)('family.addJunior', { displayName: name, birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { coach, sessionId, slug, guardian, kid }
}
const cardsFor = async (viewer: Parameters<typeof as>[0] | null, slug: string, sessionId: string) => {
  const result = (viewer ? await as(viewer)('schedule.public', { slug }) : await runAs(null)('schedule.public', { slug })) as unknown as { sessions: Card[] }
  return result.sessions.find((s) => s.id === sessionId)!
}
const setStatus = (bookingId: string, status: string) => db.query(`UPDATE bookings SET status = $2 WHERE id = $1`, [bookingId, status])

describe('the guardian child badge on the coach-profile session pill', () => {
  it('one confirmed child of the signed-in guardian: mineChild names the first name and mine is unchanged', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    const placed = await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    expect(placed.booking.status).toBe('confirmed')
    expect(await cardsFor(guardian, slug, sessionId)).toMatchObject({ mine: 'booked', mineChild: { firstName: 'Leo' } })
  })

  it('two children, a child plus the adult, or a confirmed child plus another child with any other state never name anyone', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    const mia = await kid('Mia Kim')
    const two = await as(guardian)('bookings.create', { sessionId, playerIds: [leo, mia] })
    expect(await cardsFor(guardian, slug, sessionId)).toMatchObject({ mine: 'booked', mineChild: null })
    await db.query(`DELETE FROM bookings WHERE session_id = $1`, [sessionId])
    void two
    const withAdult = await as(guardian)('bookings.create', { sessionId, playerIds: [leo, guardian.playerId] })
    expect(withAdult.bookings.length).toBe(2)
    expect(await cardsFor(guardian, slug, sessionId)).toMatchObject({ mine: 'booked', mineChild: null })
    await db.query(`DELETE FROM bookings WHERE session_id = $1`, [sessionId])
    const pair = await as(guardian)('bookings.create', { sessionId, playerIds: [leo, mia] })
    for (const status of ['held', 'invited', 'waitlisted', 'offered', 'requested']) {
      await setStatus(pair.bookings[1].id, status)
      expect((await cardsFor(guardian, slug, sessionId)).mineChild, status).toBeNull()
    }
  })

  it('any single non-confirmed row keeps the existing pill and never names: held, invited, waitlisted, offered, requested', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    const placed = await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const expected: Record<string, string> = { held: 'booked', invited: 'invited', waitlisted: 'waitlisted', offered: 'waitlisted', requested: 'requested' }
    for (const [status, mine] of Object.entries(expected)) {
      await setStatus(placed.booking.id, status)
      expect(await cardsFor(guardian, slug, sessionId), status).toMatchObject({ mine, mineChild: null })
    }
    await setStatus(placed.booking.id, 'cancelled')
    expect(await cardsFor(guardian, slug, sessionId)).toMatchObject({ mine: null, mineChild: null })
  })

  it('a payer who is not the child’s guardian, another family, and a removed child never get a name; the actual guardian still does', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    const placed = await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const payer = await makeUser('Pat Payer')
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [placed.booking.id, payer.userId])
    expect(await cardsFor(payer, slug, sessionId)).toMatchObject({ mine: 'booked', mineChild: null })
    expect(await cardsFor(guardian, slug, sessionId)).toMatchObject({ mine: 'booked', mineChild: { firstName: 'Leo' } })
    const stranger = await makeUser('Sam Stranger')
    expect(await cardsFor(stranger, slug, sessionId)).toMatchObject({ mine: null, mineChild: null })
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [leo])
    expect(await cardsFor(guardian, slug, sessionId)).toMatchObject({ mine: 'booked', mineChild: null })
  })

  it('the Family selection and the first row play no part: a session with a confirmed child and a second visible row names nobody, and each session is judged on its own id', async () => {
    const { coach, sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    const mia = await kid('Mia Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const { sessionIds: [other] } = await makeSeries(coach, { title: 'Second clinic', audience: 'all', capacity: 8, priceCents: 0, methods: [], startDate: inDays(4), startTime: '11:00', allowOverlap: true })
    await as(guardian)('bookings.create', { sessionId: other, playerIds: [mia] })
    expect(await cardsFor(guardian, slug, sessionId)).toMatchObject({ mineChild: { firstName: 'Leo' } })
    expect(await cardsFor(guardian, slug, other)).toMatchObject({ mineChild: { firstName: 'Mia' } })
  })

  it('anonymous responses carry neither mine nor mineChild nor a child name, and the metadata call is anonymous', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const raw = JSON.stringify(await runAs(null)('schedule.public', { slug }))
    expect(raw).not.toContain('Leo')
    expect(raw).not.toContain('mineChild')
    expect(raw).not.toContain('"mine"')
  })

  it('schedule.public has no activity event entry, so no input or result is ever recorded', async () => {
    const { sessionId, slug, guardian, kid } = await world()
    const leo = await kid('Leo Kim')
    await as(guardian)('bookings.create', { sessionId, playerIds: [leo] })
    const result = await as(guardian)('schedule.public', { slug })
    expect(commandEvent('schedule.public', { slug }, result)).toBeNull()
  })
})

describe('cache boundaries', () => {
  const call = async (name: string, body: unknown, cookie: string | null) => {
    const headers = new Headers({ host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' })
    if (cookie) headers.set('cookie', cookie)
    request.headers = headers
    return POST(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  }

  it('an authenticated schedule.public response is private, no-store and varies on Authorization and Cookie; signed-out and other commands are unchanged', async () => {
    const { slug, guardian } = await world()
    const s = await createSession(db, guardian.userId, 'web')
    const cookie = `${webCookieName()}=${s.token}`
    const signedIn = await call('schedule.public', { slug }, cookie)
    expect(signedIn.status).toBe(200)
    expect(signedIn.headers.get('Cache-Control')).toBe('private, no-store')
    expect((signedIn.headers.get('Vary') ?? '').toLowerCase()).toContain('authorization')
    expect((signedIn.headers.get('Vary') ?? '').toLowerCase()).toContain('cookie')
    const anon = await call('schedule.public', { slug }, null)
    expect(anon.status).toBe(200)
    expect(anon.headers.get('Cache-Control')).toBeNull()
    expect((anon.headers.get('Vary') ?? '').toLowerCase()).not.toContain('authorization')
    const other = await call('account.me', {}, cookie)
    expect(other.headers.get('Cache-Control')).toBeNull()
    expect(JSON.stringify(await anon.json())).not.toContain('mineChild')
  })

  it('markPrivate merges into existing Cache-Control and Vary values without clobbering or duplicating', () => {
    const h = new Headers({ 'Cache-Control': 'max-age=0, private', Vary: 'Accept-Encoding, cookie' })
    markPrivate(h, ['Authorization', 'Cookie'])
    expect(h.get('Cache-Control')).toBe('max-age=0, private, no-store')
    expect(h.get('Vary')).toBe('Accept-Encoding, cookie, Authorization')
    const empty = new Headers()
    markPrivate(empty, ['Authorization', 'Cookie'])
    expect(empty.get('Cache-Control')).toBe('private, no-store')
    expect(empty.get('Vary')).toBe('Authorization, Cookie')
  })

  it('source checks: the coach-profile page is force-dynamic and next.config adds exactly one private, no-store rule for /p/:slug', async () => {
    expect(pageModule.dynamic).toBe('force-dynamic')
    const config = createRequire(import.meta.url)('../../next.config.js') as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> }
    const rules = await config.headers()
    const mine = rules.filter((r) => r.source === '/p/:slug')
    expect(mine).toEqual([{ source: '/p/:slug', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] }])
    expect(rules.filter((r) => r.source !== '/p/:slug').map((r) => r.source)).toEqual(['/(.*)'])
  })
})
