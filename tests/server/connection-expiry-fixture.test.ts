import { afterEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const FIXTURE_NOW = '2026-12-01T00:25:00.000Z'
const SENT_AT = '2026-11-05T12:00:00.000Z'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('connection request expiry follows the business clock', () => {
  it('lists a fixture-window invite after real time advances, and drops it on the wall clock without the fixture', async () => {
    await resetDb()
    const lee = await makeUser('Lee Park')
    const alex = await makeUser('Alex Rivera')
    await db.query(`INSERT INTO connection_requests (id, from_user_id, to_user_id, note, created_at) VALUES ('crq_fixture1', $1, $2, 'Hi Alex!', $3)`,
      [lee.userId, alex.userId, SENT_AT])

    vi.useFakeTimers({ now: new Date('2027-01-15T12:00:00.000Z'), toFake: ['Date'] })
    const wall = await as(alex)('connections.requests', {}) as unknown as { incoming: { requestId: string }[] }
    expect(wall.incoming.map((r) => r.requestId)).toEqual([])

    const address = new URL(process.env.DATABASE_URL!)
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', `${address.hostname}:${address.port}`)
    vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
    vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', FIXTURE_NOW)
    vi.stubEnv('PUSH_MODE', 'off')
    vi.stubEnv('LOG_SINK', 'off')
    const lane = await as(alex)('connections.requests', {}) as unknown as { incoming: { requestId: string }[] }
    expect(lane.incoming.map((r) => r.requestId)).toEqual(['crq_fixture1'])
  })
})
