import { Client } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { openAvailability } from '@/server/modules/availability/open'
import type { bookTime } from '@/server/modules/bookings/book-time'

type Read = Awaited<ReturnType<typeof openAvailability>>
type Booked = Awaited<ReturnType<typeof bookTime>>
type Slot = Read['days'][number]['slots'][number]
type Fail = { status: number; details?: { reason?: string; nextAvailableDate?: string | null } }

const real = Boolean(process.env.TEST_DATABASE_URL)
const held: Client[] = []
beforeEach(async () => { if (real) await resetDb() })
afterEach(async () => { for (const c of held.splice(0)) { await c.query('ROLLBACK').catch(() => undefined); await c.end().catch(() => undefined) } })

const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const at = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()

async function coach() {
  const c = await makeProvider('Coach Alex', { coaching: true, hitting: false })
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, timezone = $2, gap_minutes = 0 WHERE id = $1`, [c.providerId, LA])
  await as(c)('courts.save', { name: 'Acorn Park' })
  const r = await as(c)('availability.days', { from: D, to: D })
  await as(c)('availability.add', { date: D, startsAt: at(D, '09:00'), endsAt: at(D, '13:00'), recurrence: 'once', court: { mode: 'default' }, revision: r.revision } as never)
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId]))[0].slug
  return { c, slug }
}
const token = async (slug: string, time: string) => ((await as(null)('availability.open', { slug, from: D, days: 1 } as never)) as Read).days[0].slots.find((s: Slot) => s.startsAt === at(D, time))!.slotToken
const book = (who: Parameters<typeof as>[0], t: string) => (as(who)('bookings.bookTime', { slotToken: t, method: 'venmo' } as never) as Promise<Booked>)
const settle = (p: Promise<unknown>) => p.then((v) => ({ ok: v as Booked }), (e) => ({ err: e as Fail }))
const live = (time: string) => db.query<{ id: string }>(`SELECT s.id FROM sessions s WHERE s.status = 'scheduled' AND s.starts_at = $1`, [at(D, time)])

describe.skipIf(!real)('bookings.bookTime on real PostgreSQL', () => {
  it('many players claiming the same hour at once: exactly one wins, every other attempt is 409, one lesson exists', async () => {
    for (let round = 0; round < 6; round++) {
      await resetDb()
      const { slug } = await coach()
      const players = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => makeUser(`Player ${n}`)))
      const t = await token(slug, '10:00')
      const results = await Promise.all(players.map((p) => settle(book(p, t))))
      expect(results.filter((r) => 'ok' in r)).toHaveLength(1)
      for (const r of results) if ('err' in r) expect(r.err).toMatchObject({ status: 409, details: { reason: 'time_unavailable' } })
      expect(await live('10:00')).toHaveLength(1)
      expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings`))[0].n).toBe(1)
    }
  })

  it('the same player retrying at once gets one booking back every time and creates one lesson', async () => {
    for (let round = 0; round < 4; round++) {
      await resetDb()
      const { slug } = await coach()
      const maya = await makeUser('Maya')
      const t = await token(slug, '11:00')
      const results = await Promise.all([1, 2, 3, 4].map(() => settle(book(maya, t))))
      const ids = new Set(results.flatMap((r) => ('ok' in r ? [r.ok.booking.id] : [])))
      expect(ids.size).toBe(1)
      for (const r of results) if ('err' in r) expect(r.err).toMatchObject({ status: 409 })
      expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability`))[0].n).toBe(1)
    }
  })

  it('bookTime racing a coach-created lesson on the same hour: never two live lessons on that hour', async () => {
    for (let round = 0; round < 6; round++) {
      await resetDb()
      const { slug, c } = await coach()
      const maya = await makeUser('Maya')
      const t = await token(slug, '12:00')
      const coachCreate = as(c)('offerings.create', { kind: 'group', title: 'Clinic', capacity: 4, priceCents: 0, methods: [], startDate: D, startTime: '12:00', durationMinutes: 60 } as never)
      const [a, b] = await Promise.all([settle(book(maya, t)), settle(coachCreate)])
      const lessons = await live('12:00')
      expect(lessons.length).toBeLessThanOrEqual(1)
      expect(('ok' in a ? 1 : 0) + ('ok' in b ? 1 : 0)).toBe(1)
      for (const r of [a, b]) if ('err' in r) expect([409, 400]).toContain(r.err.status)
    }
  })

  it('bookTime racing a coach cancel of the previous booking on that hour: consistent outcome, never two live lessons', async () => {
    for (let round = 0; round < 6; round++) {
      await resetDb()
      const { slug, c } = await coach()
      const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
      const first = await book(maya, await token(slug, '09:00'))
      const sessionId = (await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [first.booking.id]))[0].id
      const stale = await token(slug, '10:00')
      await as(maya)('bookings.cancel', { bookingId: first.booking.id })
      const [race, cancel] = await Promise.all([settle(book(sam, stale)), settle(as(c)('sessions.cancel', { sessionId, reason: 'Rain' } as never))])
      expect('ok' in race).toBe(true)
      void cancel
      expect((await live('09:00')).length).toBe(0)
      expect((await live('10:00')).length).toBe(1)
    }
  })

  it('the player cancel and a new claim on the same hour at once: the hour ends booked by exactly one live booking or open, never both', async () => {
    for (let round = 0; round < 6; round++) {
      await resetDb()
      const { slug } = await coach()
      const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
      const first = await book(maya, await token(slug, '10:00'))
      const t = await token(slug, '12:00')
      const [cancel, next] = await Promise.all([settle(as(maya)('bookings.cancel', { bookingId: first.booking.id })), settle(book(sam, t))])
      expect('ok' in cancel).toBe(true)
      expect('ok' in next).toBe(true)
      const liveBookings = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.status = 'scheduled' AND b.status IN ('confirmed','held')`)
      expect(liveBookings[0].n).toBe(1)
    }
  })

  it('the court chosen for the token must still be the eligible court when the lock is taken: a court change between the pre-lock resolution and the lock-held re-derive is a neutral 409 with no effect', async () => {
    const { slug, c } = await coach()
    const maya = await makeUser('Maya')
    const acorn = (await db.query<{ id: string }>(`SELECT id FROM courts WHERE name = 'Acorn Park'`))[0].id
    const t = await token(slug, '10:00')
    const holder = new Client({ connectionString: process.env.DATABASE_URL })
    await holder.connect()
    held.push(holder)
    await holder.query('BEGIN')
    await holder.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [c.providerId])
    const attempt = settle(book(maya, t))
    for (let i = 0; i < 200; i++) {
      const waiting = await db.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND pid <> pg_backend_pid()`)
      if (waiting.length) break
      if (i === 199) throw new Error('bookTime never waited for the provider lock')
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    await as(c)('courts.save', { name: 'Aardvark Court' })
    const firstNow = (await db.query<{ id: string; name: string }>(`SELECT id, name FROM courts ORDER BY name LIMIT 1`))[0]
    expect(firstNow.name).toBe('Aardvark Court')
    expect(firstNow.id).not.toBe(acorn)
    await holder.query('COMMIT')
    const result = await attempt
    expect('err' in result && result.err).toMatchObject({ status: 409, details: { reason: 'time_unavailable' } })
    for (const table of ['bookings', 'payments', 'package_purchases']) expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0].n).toBe(0)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability`))[0].n).toBe(0)
    expect(await live('10:00')).toHaveLength(0)
    const again = await token(slug, '10:00')
    const ok = await book(maya, again)
    expect(ok.booking.status).toBe('confirmed')
    expect((await db.query<{ court_id: string }>(`SELECT court_id FROM offerings WHERE booked_from_availability`))[0].court_id).toBe(firstNow.id)
  })
})
