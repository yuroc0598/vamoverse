import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

// Business Nov 30; free Dec 1–5 camp. A new family's confirmed signup must
// write its first-join row while the wall clock (Dec 11) is past the camp.
const NOV30 = '2026-11-30T16:25:00Z'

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

describe('camp first-join follows the business clock', () => {
  it('a confirmed Dec 1–5 camp signup at business Nov 30 writes chat_first_join', async () => {
    clock(NOV30)
    const coach = await makeProvider('Alex Rivera')
    const detail = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10,
      schedule: { startDate: '2026-12-01', endDate: '2026-12-05', startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Whole week', priceCents: 0 }],
      waiverBody: 'Tennis has risks.',
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const view = await as(coach)('events.get', { eventId: detail.event.id }) as unknown as { options: { id: string }[]; waiver: { id: string } }
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)('events.register', {
      eventId: detail.event.id, optionId: view.options[0].id, playerId: maya.playerId, photoConsent: true,
      waiver: { waiverId: view.waiver.id, signatureName: maya.displayName, agree: true },
    }) as unknown as { registration: { id: string; status: string } }
    expect(signed.registration.status).toBe('confirmed')
    expect(await db.query(`SELECT kind, source_id AS "sourceId" FROM chat_first_join WHERE user_id = $1`, [maya.userId]))
      .toEqual([{ kind: 'event', sourceId: detail.event.id }])
  })
})
