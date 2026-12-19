import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Dec 4 09:00–10:00 PT lesson, viewed at three business instants:
// Dec 1 (Nov 30 16:25 PT) → upcoming, outside the 24h window
// Dec 3 12:00 PT → inside the window (late) but movable-deadline passed
// Dec 4 12:00 PT → ended
const DEC1 = '2026-12-01T00:25:00Z'
const DEC3_NOON_PT = '2026-12-03T20:00:00Z'
const DEC4_NOON_PT = '2026-12-04T20:00:00Z'

function clock(now: string) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', now)
}

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

async function world() {
  clock(DEC1)
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  await db.query(`UPDATE providers SET cancel_window_hours = 24 WHERE id = $1`, [coach.providerId])
  const maya = await makeUser('Maya Chen')
  const a = await makeSeries(coach, { title: 'Private A', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '18:00' })
  const b = await makeSeries(coach, { title: 'Private B', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '19:30' })
  const aid = (a.sessionIds as string[])[0]
  const bid = (b.sessionIds as string[])[0]
  // Change 11: same class identity — both dates belong to one offering.
  await db.query(`UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2`, [aid, bid])
  await db.query(`UPDATE sessions SET starts_at = '2026-12-04 09:00:00-08', ends_at = '2026-12-04 10:00:00-08' WHERE id = $1`, [aid])
  await db.query(`UPDATE sessions SET starts_at = '2026-12-05 11:00:00-08', ends_at = '2026-12-05 12:00:00-08' WHERE id = $1`, [bid])
  const made = await as(maya)('bookings.create', { sessionId: aid, method: 'cash' }) as unknown as { booking: { id: string } }
  return { coach, maya, aid, bid, bookingId: made.booking.id }
}

const detail = (viewer: Parameters<typeof as>[0], bookingId: string) =>
  as(viewer)('bookings.get', { bookingId }) as Promise<{ cancelTerms: { late: boolean } | null }>

describe('booking detail follows the business clock', () => {
  it('Dec 4 lesson at business-now Dec 1: cancelTerms present, late=false, move targets listed', async () => {
    const { maya, bid, bookingId } = await world()
    const d = await detail(maya, bookingId)
    expect(d.cancelTerms).not.toBeNull()
    expect(d.cancelTerms!.late).toBe(false)
    const targets = await as(maya)('bookings.moveTargets', { bookingId }) as unknown as { allowed: boolean; times: { sessionId: string }[] }
    expect(targets.allowed).toBe(true)
    expect(targets.times.map((t) => t.sessionId)).toContain(bid)
  })

  it('same lesson at business-now Dec 3 noon: cancelTerms present, late=true, move forbidden', async () => {
    const { maya, bookingId } = await world()
    clock(DEC3_NOON_PT)
    const d = await detail(maya, bookingId)
    expect(d.cancelTerms).not.toBeNull()
    expect(d.cancelTerms!.late).toBe(true)
    const targets = await as(maya)('bookings.moveTargets', { bookingId }) as unknown as { allowed: boolean; times: unknown[] }
    expect(targets.allowed).toBe(false)
    expect(targets.times).toEqual([])
  })

  it('same lesson at business-now Dec 4 noon: ended, cancelTerms absent', async () => {
    const { coach, maya, aid, bookingId } = await world()
    clock(DEC4_NOON_PT)
    expect((await detail(maya, bookingId)).cancelTerms).toBeNull()
    const managed = await as(coach)('sessions.get', { sessionId: aid }) as unknown as { ended: boolean; actions: { cancel: boolean; change: boolean } }
    expect(managed.ended).toBe(true)
    expect(managed.actions.cancel).toBe(false)
    expect(managed.actions.change).toBe(false)
  })

  it('Dec 4 lesson at business-now Dec 1: session actions offer cancel and change', async () => {
    const { coach, aid } = await world()
    const managed = await as(coach)('sessions.get', { sessionId: aid }) as unknown as { ended: boolean; actions: { cancel: boolean; change: boolean } }
    expect(managed.ended).toBe(false)
    expect(managed.actions.cancel).toBe(true)
    expect(managed.actions.change).toBe(true)
  })
})
