import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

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

describe('offerings.addDate follows the business clock', () => {
  it('Dec 3 addDate at business Dec 1 succeeds although the wall date is Dec 11', async () => {
    clock(DEC1)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const r = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '09:00', startDate: '2026-12-04' })
    const done = await as(coach)('offerings.addDate', { offeringId: r.offering.id, date: '2026-12-03' }) as unknown as { sessionId: string }
    expect(done.sessionId).toBeTruthy()
    const [row] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [done.sessionId])
    expect(row.startsAt.toISOString()).toBe('2026-12-03T17:00:00.000Z')
  })
})
