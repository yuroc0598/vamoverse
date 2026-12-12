import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Paid Dec 7 09:00-10:00 PT private lesson; business clock Nov 30:
// the lesson is upcoming in business time (wall Dec 11 would call it past).
const NOV30 = '2026-11-30T16:25:00Z'
const DEC7_AFTER = '2026-12-07T20:00:00Z'

function clock(now: string) {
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

async function paidWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await connectPayouts(coach)
  const maya = await makeUser('Maya Chen')
  const s = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['card'], priceCents: 9000 })
  const sid = (s.sessionIds as string[])[0]
  await db.query(`UPDATE sessions SET starts_at = '2026-12-07 09:00:00-08', ends_at = '2026-12-07 10:00:00-08' WHERE id = $1`, [sid])
  const made = await as(maya)('bookings.create', { sessionId: sid, method: 'card' }) as unknown as { booking: { id: string }; checkoutUrl: string }
  await payCheckout(made.checkoutUrl)
  return { coach, maya, sid, bookingId: made.booking.id }
}

describe('sessions.cancel follows the business clock', () => {
  it('coach cancelling a paid Dec 7 private lesson at business-time Nov 30 succeeds with a full refund', async () => {
    clock(NOV30)
    const { coach, sid, bookingId } = await paidWorld()
    const out = await as(coach)('sessions.cancel', { sessionId: sid }) as unknown as { cancelled: number; notified: number }
    expect(out.cancelled).toBe(1)
    expect(await db.query(`SELECT status FROM sessions WHERE id = $1`, [sid])).toEqual([{ status: 'cancelled' }])
    expect(await db.query(`SELECT status, payment_status AS "paymentStatus" FROM bookings WHERE id = $1`, [bookingId]))
      .toEqual([{ status: 'cancelled', paymentStatus: 'refunded' }])
  })

  it('the same lesson at business-time Dec 7 evening refuses as ended', async () => {
    clock(NOV30)
    const { coach, sid } = await paidWorld()
    clock(DEC7_AFTER)
    await expect(as(coach)('sessions.cancel', { sessionId: sid }))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'session_ended' } })
    expect(await db.query(`SELECT status FROM sessions WHERE id = $1`, [sid])).toEqual([{ status: 'scheduled' }])
  })
})
