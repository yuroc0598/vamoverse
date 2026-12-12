import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, tx } from '@/server/db'
import { expireRegistrationHolds } from '@/server/modules/events/registrations'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

// Business Dec 1 (Nov 30 16:25 PT) while the wall clock is Dec 11:
// a hold taken at business Dec 1 must survive the expiry sweep.
const DEC1 = '2026-12-01T00:25:00Z'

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

describe('camp registration holds follow the business clock', () => {
  it('a hold taken at business Dec 1 does not expire while real now is Dec 11', async () => {
    clock(DEC1)
    const coach = await makeProvider()
    await connectPayouts(coach)
    const detail = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['card'], capacity: 10,
      schedule: { startDate: '2026-12-20', endDate: '2026-12-24', startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Whole week', priceCents: 40000 }],
      waiverBody: 'Tennis has risks.',
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const view = await as(coach)('events.get', { eventId: detail.event.id }) as unknown as { options: { id: string }[]; waiver: { id: string } }
    const maya = await makeUser('Maya')
    const signed = await as(maya)('events.register', {
      eventId: detail.event.id, optionId: view.options[0].id, playerId: maya.playerId, photoConsent: true,
      waiver: { waiverId: view.waiver.id, signatureName: maya.displayName, agree: true },
    }) as unknown as { registration: { id: string; status: string } }
    expect(signed.registration.status).toBe('held')
    const [hold] = await db.query<{ hold: Date }>(`SELECT hold_expires_at AS hold FROM event_registrations WHERE id = $1`, [signed.registration.id])
    expect(hold.hold.toISOString()).toBe('2026-12-01T00:55:00.000Z')
    expect(await expireRegistrationHolds(db, tx)).toBe(0)
    expect(await db.query(`SELECT status FROM event_registrations WHERE id = $1`, [signed.registration.id])).toEqual([{ status: 'held' }])
  })
})
