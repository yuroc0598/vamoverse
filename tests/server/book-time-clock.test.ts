import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { addDays, todayIn, zonedToUtc } from '@/lib/time'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { openAvailability } from '@/server/modules/availability/open'

type Read = Awaited<ReturnType<typeof openAvailability>>

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const LA = 'America/Los_Angeles'
const BIZ_TODAY = addDays(todayIn(LA), -8)
const BIZ_LATER = addDays(BIZ_TODAY, 7)
const FIXTURE_NOW = zonedToUtc(BIZ_TODAY, '16:25', LA).toISOString().replace(/\.\d{3}Z$/, 'Z')
const at = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()

function fixtureClock(options: { guard?: boolean } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, undefined)
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  if (options.guard !== false) vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', FIXTURE_NOW)
}

async function world() {
  const c = await makeProvider('Coach Alex', { coaching: true, hitting: false })
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, timezone = $2, gap_minutes = 0 WHERE id = $1`, [c.providerId, LA])
  await as(c)('courts.save', { name: 'Acorn Park' })
  for (const [date, from, to] of [[BIZ_TODAY, '15:00', '19:00'], [BIZ_LATER, '09:00', '13:00']]) {
    await db.query(`INSERT INTO provider_availability_once (id, provider_id, on_date, start_time, end_time) VALUES ($1, $2, $3, $4, $5)`, [newId('avo'), c.providerId, date, from, to])
  }
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId]))[0].slug
  return { c, slug }
}

const read = (slug: string, from: string, days = 8) => as(null)('availability.open', { slug, from, days, role: 'private' } as never) as Promise<Read>
const slotOf = (r: Read, date: string, time: string) => r.days.find((d) => d.date === date)?.slots.find((s) => s.startsAt === at(date, time))
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.message}`)

describe('Book with the isolated fixture business clock', () => {
  it('derives Today and a later week from business time, books a slot whose start is already past on the wall clock, and keeps token and hold timers on real time', async () => {
    const { slug } = await world()
    fixtureClock()
    const r = await read(slug, BIZ_TODAY)
    expect(r.today).toBe(BIZ_TODAY)
    expect(r.days.find((d) => d.date === BIZ_TODAY)!.slots.map((s) => s.startsAt)).toEqual(['17:00', '18:00'].map((t) => at(BIZ_TODAY, t)))
    expect(r.days.find((d) => d.date === BIZ_LATER)!.slots.map((s) => s.startsAt)).toEqual(['09:00', '10:00', '11:00', '12:00'].map((t) => at(BIZ_LATER, t)))
    expect((await read(slug, addDays(BIZ_TODAY, 1), 3)).nextAvailableDate).toBeNull()
    expect((await read(slug, addDays(BIZ_TODAY, 1), 8)).nextAvailableDate).toBe(BIZ_LATER)
    const maya = await makeUser('Maya')
    const done = await as(maya)('bookings.bookTime', { slotToken: slotOf(r, BIZ_LATER, '10:00')!.slotToken, method: 'venmo' } as never) as { booking: { status: string } }
    expect(done.booking.status).toBe('confirmed')
    const [session] = await db.query<{ starts_at: Date }>(`SELECT s.starts_at FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.booked_from_availability`)
    expect(session.starts_at.getTime()).toBeLessThan(Date.now())
    const today = await as(maya)('bookings.bookTime', { slotToken: slotOf(r, BIZ_TODAY, '17:00')!.slotToken, method: 'venmo' } as never) as { booking: { status: string } }
    expect(today.booking.status).toBe('confirmed')
    const again = await read(slug, BIZ_TODAY)
    expect(slotOf(again, BIZ_LATER, '10:00')).toBeUndefined()
    expect(slotOf(again, BIZ_TODAY, '17:00')).toBeUndefined()
    expect(slotOf(again, BIZ_LATER, '09:00')).toBeDefined()
  })

  it('the card hold and the checkout clock stay on real time while the schedule uses business time', async () => {
    const { slug } = await world()
    fixtureClock()
    const r = await read(slug, BIZ_TODAY)
    const sam = await makeUser('Sam')
    const held = await as(sam)('bookings.bookTime', { slotToken: slotOf(r, BIZ_LATER, '11:00')!.slotToken, method: 'card' } as never) as { booking: { id: string; status: string } }
    expect(held.booking.status).toBe('held')
    const [row] = await db.query<{ hold: Date }>(`SELECT hold_expires_at AS hold FROM bookings WHERE id = $1`, [held.booking.id])
    expect(row.hold.getTime()).toBeGreaterThan(Date.now())
    expect(row.hold.getTime()).toBeLessThan(Date.now() + 31 * 60_000)
  })

  it('with the fixture clock a coach can also create a one-time session on a business-future date that the wall clock has passed; without it that is refused as before', async () => {
    const { c } = await world()
    const body = { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: BIZ_LATER, startTime: '14:00', durationMinutes: 60 }
    expect(await reason(as(c)('offerings.create', body as never))).toBe('400:start_passed')
    fixtureClock()
    expect(await reason(as(c)('offerings.create', body as never))).toBe('ok')
  })

  it('without the fixture clock a past day is never offered, and a token issued under the fixture clock cannot book once it is off', async () => {
    const { slug } = await world()
    fixtureClock()
    const r = await read(slug, BIZ_TODAY)
    const token = slotOf(r, BIZ_LATER, '12:00')!.slotToken
    vi.unstubAllEnvs()
    const real = await read(slug, BIZ_TODAY)
    expect(real.today).toBe(todayIn(LA))
    expect(real.days.some((d) => d.date === BIZ_LATER)).toBe(false)
    expect(real.days.every((d) => d.slots.every((s) => Date.parse(s.startsAt) > Date.now()))).toBe(true)
    const maya = await makeUser('Maya')
    expect(await reason(as(maya)('bookings.bookTime', { slotToken: token, method: 'venmo' } as never))).toBe('409:time_unavailable')
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings`))[0].n).toBe(0)
  })

  it('under the fixture clock the token and slots never expose the court id to guest, player or guardian, the token expires on real time, and the verified coach sees the id and can Invite on a business-future slot', async () => {
    const { c, slug } = await world()
    fixtureClock()
    const courtId = (await db.query<{ id: string }>(`SELECT id FROM courts`))[0].id
    const maya = await makeUser('Maya')
    const dave = await makeUser('Dave Kim')
    for (const viewer of [null, maya, dave]) {
      const r = await as(viewer)('availability.open', { slug, from: BIZ_TODAY, days: 8, role: 'private' } as never) as Read
      expect(JSON.stringify(r)).not.toContain(courtId)
      const slot = slotOf(r, BIZ_LATER, '09:00')!
      expect(slot.courtId).toBeNull()
      const claims = JSON.parse(Buffer.from(slot.slotToken.split('.')[0], 'base64url').toString('utf8')) as { x: number }
      expect(claims.x).toBeGreaterThan(Date.now())
      expect(claims.x).toBeLessThanOrEqual(Date.now() + 10 * 60_000 + 5_000)
      expect(Buffer.from(slot.slotToken.split('.')[0], 'base64url').toString('utf8')).not.toContain(courtId)
    }
    const own = await as(c)('availability.open', { slug, from: BIZ_TODAY, days: 8, role: 'private' } as never) as Read
    const slot = slotOf(own, BIZ_LATER, '12:00')!
    expect(slot.courtId).toBe(courtId)
    await as(maya)('clients.join', { code: await inviteCode(c) })
    const made = await as(c)('offerings.create', { kind: 'private', title: 'Private lesson', capacity: 1, slotsPerDay: 1, priceCents: slot.priceCents, methods: ['venmo'],
      startDate: BIZ_LATER, startTime: '12:00', durationMinutes: own.lengthMinutes!, courtId: slot.courtId, forPlayerId: maya.playerId } as never) as { booking: { status: string } | null }
    expect(made.booking).toMatchObject({ status: 'invited' })
    const booked = await as(dave)('bookings.bookTime', { slotToken: slotOf(await as(null)('availability.open', { slug, from: BIZ_TODAY, days: 8, role: 'private' } as never) as Read, BIZ_LATER, '10:00')!.slotToken, method: 'venmo' } as never) as { booking: { status: string } }
    expect(booked.booking.status).toBe('confirmed')
    await db.query(`DELETE FROM courts WHERE id = $1`, [courtId])
    const stale = slotOf(own, BIZ_LATER, '11:00')!.slotToken
    expect(await reason(as(await makeUser('Sam'))('bookings.bookTime', { slotToken: stale, method: 'venmo' } as never))).toBe('409:time_unavailable')
  })

  it('a business-clock value without the self-play guard is refused, never silently ignored', async () => {
    const { slug } = await world()
    fixtureClock({ guard: false })
    await expect(read(slug, BIZ_TODAY)).rejects.toThrow(/self-play/)
  })
})
