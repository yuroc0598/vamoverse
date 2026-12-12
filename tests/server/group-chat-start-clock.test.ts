import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

function fixtureClock(now: string) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, undefined)
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', now)
}

describe('messages.start offering thread on the business clock (269b)', () => {
  it('qualifies an upcoming-only booking on business time, not wall time', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    fixtureClock('2026-11-28T12:00:00Z')
    const clinic = await makeSeries(coach, { title: '3.5 Doubles Clinic', kind: 'group', capacity: 4, startDate: '2026-12-04', startTime: '18:00' })
    await as(maya)('bookings.create', { sessionId: clinic.sessionIds[0] })
    await db.query(`UPDATE bookings SET status = 'invited' WHERE offering_id = $1`, [clinic.offering.id])
    fixtureClock('2026-12-01T12:00:00Z')
    const dec1 = await as(maya)('messages.start', { offeringId: clinic.offering.id })
    expect(typeof dec1.threadId).toBe('string')
    fixtureClock('2026-12-05T12:00:00Z')
    await expect(as(maya)('messages.start', { offeringId: clinic.offering.id })).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE offering_id = $1`, [clinic.offering.id])
    const ingroup = await as(maya)('messages.start', { offeringId: clinic.offering.id })
    expect(ingroup.threadId).toBe(dec1.threadId)
  })
})
