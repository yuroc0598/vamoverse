import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { applyProcessorEvent } from '@/server/modules/payments/settlement'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

async function paidCoach() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  return coach
}

const sessionsOf = async (coach: Parameters<typeof as>[0], scope: 'upcoming' | 'past') =>
  as(coach)('sessions.offered', { scope })

describe('sessions.offered proof matrix (CTO ruling)', () => {
  it('unequal fees: the group total is the ledger sum, never seats × sticker', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['card', 'venmo'], cardTiming: 'at_booking', repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    const leo = await makeUser('Leo Park')
    const a = await as(maya)('bookings.create', { sessionId: sid, method: 'card' })
    await payCheckout(a.checkoutUrl)
    const b = await as(leo)('bookings.create', { sessionId: sid, method: 'venmo' })
    await db.query(`UPDATE bookings SET price_cents = 4000, balance_due_cents = 4000 WHERE id = $1`, [b.booking.id])
    const [row] = await sessionsOf(coach, 'upcoming')
    expect(row).toMatchObject({ id: sid, title: 'Clinic', counterpart: null, bookingAmountCents: null })
    expect(row.totalCents).toBe(10000)
  })

  it('cancelled and refunded money leaves the total', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['card'], cardTiming: 'at_booking', repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    const a = await as(maya)('bookings.create', { sessionId: sid, method: 'card' })
    await payCheckout(a.checkoutUrl)
    expect((await sessionsOf(coach, 'upcoming'))[0].totalCents).toBe(6000)
    const [pay] = await db.query<{ id: string; intent: string }>(`SELECT id, payment_intent_id AS intent FROM payments WHERE booking_id = $1`, [a.booking.id])
    await applyProcessorEvent(db, 'evt_refund_1', { type: 'payment.refunded', paymentIntentId: pay.intent, refundedCents: 6000 }, 'dev')
    await as(maya)('bookings.cancel', { bookingId: a.booking.id })
    expect((await sessionsOf(coach, 'upcoming'))[0].totalCents).toBe(0)
  })

  it('second date: each session of a series carries its own total', async () => {
    const coach = await paidCoach()
    const { sessionIds } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: [1, 3], endDate: inDays(150) })
    const [s1, s2] = sessionIds
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: s1, method: 'venmo' })
    const rows = await sessionsOf(coach, 'upcoming')
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(s1)!.totalCents).toBe(6000)
    expect(byId.get(s2)!.totalCents).toBe(0)
    expect(byId.get(s1)!.title).toBe(byId.get(s2)!.title)
    expect(new Date(byId.get(s1)!.startsAt).getTime()).not.toBe(new Date(byId.get(s2)!.startsAt).getTime())
  })

  it('1:1 keeps counterpart plus that booking’s amount; groups carry no names', async () => {
    const coach = await paidCoach()
    const solo = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null })
    const grp = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    const sid1 = (await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [solo.offering.id]))[0].id
    const sid2 = (await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [grp.offering.id]))[0].id
    await as(maya)('bookings.create', { sessionId: sid1, method: 'venmo' })
    await as(maya)('bookings.create', { sessionId: sid2, method: 'venmo' })
    const rows = await sessionsOf(coach, 'upcoming')
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(sid1)).toMatchObject({ counterpart: 'Maya Chen', bookingAmountCents: 9000, totalCents: 9000 })
    expect(byId.get(sid2)).toMatchObject({ counterpart: null, bookingAmountCents: null, totalCents: 6000 })
    for (const r of rows) expect(JSON.stringify(r)).not.toContain('Leo')
  })

  it('scopes to the provider: another coach’s sessions never appear', async () => {
    const coach = await paidCoach()
    const other = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await connectPayouts(other)
    await as(other)('payHow.update', { venmoHandle: 'sam-hits' })
    await makeSeries(coach, { title: 'Clinic', capacity: 4, repeatWeekdays: null })
    await makeSeries(other, { title: 'Hit', kind: 'hitting', capacity: 1, repeatWeekdays: null })
    const mine = await sessionsOf(coach, 'upcoming')
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.every((r) => r.title === 'Clinic')).toBe(true)
    expect(await sessionsOf(other, 'past')).toEqual([])
  })
})

describe('sessions.offered business clock parity', () => {
  it('a session between fixture-now and wall-now reads upcoming on both sides', async () => {
    for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY']) vi.stubEnv(key, undefined)
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('PUSH_MODE', 'off')
    vi.stubEnv('LOG_SINK', 'off')
    vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
    // Fixture now: 8 days ago. The session ends 2 days ago: past on the wall
    // clock, upcoming on the business clock.
    const fixture = new Date(Date.now() - 8 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', fixture)
    const coach = await paidCoach()
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days' - interval '1 hour', ends_at = now() - interval '2 days' WHERE id = $1`, [sid])
    const offeredUp = await as(coach)('sessions.offered', { scope: 'upcoming' })
    const offeredPast = await as(coach)('sessions.offered', { scope: 'past' })
    const mineUp = await as(maya)('bookings.mine', { scope: 'upcoming' })
    const minePast = await as(maya)('bookings.mine', { scope: 'past' })
    expect(offeredUp.map((r) => r.id)).toContain(sid)
    expect(offeredPast.map((r) => r.id)).not.toContain(sid)
    expect(mineUp.map((b) => b.sessionId)).toContain(sid)
    expect(minePast.map((b) => b.sessionId)).not.toContain(sid)
  })
})
