import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Business Nov 30; Noah's coach-moved Dec 1 lesson (moved_by_coach, unanswered)
// must show its To do card while the wall clock is Dec 11.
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

describe('moved-lesson To do card follows the business clock', () => {
  it('at business Nov 30, an unanswered coach move on Dec 1 shows its card', async () => {
    clock(NOV30)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const noah = await makeUser('Noah')
    const s = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000 })
    const sid = (s.sessionIds as string[])[0]
    await db.query(`UPDATE sessions SET starts_at = '2026-12-01 09:00:00-08', ends_at = '2026-12-01 10:00:00-08' WHERE id = $1`, [sid])
    const made = await as(noah)('bookings.create', { sessionId: sid, method: 'cash' }) as unknown as { booking: { id: string } }
    await as(coach)('sessions.move', { sessionId: sid, startTime: '10:30' })
    const [mark] = await db.query<{ moved: boolean }>(`SELECT moved_by_coach AS moved FROM bookings WHERE id = $1`, [made.booking.id])
    expect(mark.moved).toBe(true)
    const todo = await as(noah)('todo.list', {}) as unknown as { cards: { id: string; kind: string }[] }
    expect(todo.cards.map((c) => c.id)).toContain(`move:${made.booking.id}`)
  })
})
