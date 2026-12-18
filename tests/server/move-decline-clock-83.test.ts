import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('HOLD-83: move_declined_at follows the business clock', () => {
  it('declined_at sits on the fixture clock, not DB wall time', async () => {
    for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY']) vi.stubEnv(key, undefined)
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('PUSH_MODE', 'off')
    vi.stubEnv('LOG_SINK', 'off')
    vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
    // Fixture now: 8 days ago. A wall-clock write would land ~8 days off.
    const fixture = new Date(Date.now() - 8 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', fixture)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(coach)('sessions.move', { sessionId: sid, startTime: '20:30' })
    await as(maya)('bookings.declineChange', { bookingId: booking.id })
    const [row] = await db.query<{ declined: Date }>(`SELECT move_declined_at AS declined FROM bookings WHERE id = $1`, [booking.id])
    expect(row.declined).not.toBeNull()
    // On the business clock (minutes), not wall time (days off).
    expect(Math.abs(new Date(row.declined).getTime() - new Date(fixture).getTime())).toBeLessThan(5 * 60_000)
    expect(Math.abs(new Date(row.declined).getTime() - Date.now())).toBeGreaterThan(24 * 3_600_000)
  })
})
