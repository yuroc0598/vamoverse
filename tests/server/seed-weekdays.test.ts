import { afterEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'

afterEach(() => vi.useRealTimers())

const JD = 'Junior Development (10–14)'
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const AWKWARD_BASE = [
  '2026-12-02T20:00:00Z', '2026-12-03T07:30:00Z', '2026-12-04T23:30:00Z', '2026-12-05T08:10:00Z', '2026-12-06T15:00:00Z', '2026-12-07T06:59:00Z', '2026-12-08T18:20:00Z',
]
const WEEKS_AHEAD = Math.max(0, Math.ceil((Date.now() - Date.parse(AWKWARD_BASE[0])) / WEEK_MS))
const AWKWARD = AWKWARD_BASE.map((t) => new Date(Date.parse(t) + WEEKS_AHEAD * WEEK_MS).toISOString().replace('.000Z', 'Z'))

async function misplaced() {
  return db.query<{ title: string; startsAt: Date; weekday: number }>(
    `SELECT o.title, s.starts_at AS "startsAt", extract(dow FROM s.starts_at AT TIME ZONE o.timezone)::int AS weekday
     FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.title = $1 AND o.repeat_weekdays IS NOT NULL AND s.status = 'scheduled' AND NOT (extract(dow FROM s.starts_at AT TIME ZONE o.timezone)::int = ANY(o.repeat_weekdays))
     ORDER BY o.title, s.starts_at`, [JD])
}

describe('the seeded Junior Development series sits on the weekday it says', () => {
  it.each(AWKWARD)('with the clock at %s, every Junior Development lesson, past and upcoming, is on its weekday', async (now) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    await resetDb()
    expect(await seed()).toBe(true)
    expect(await misplaced()).toEqual([])
    const [jd] = await db.query<{ days: number[]; sessions: number }>(
      `SELECT o.repeat_weekdays AS days, (SELECT count(*)::int FROM sessions s WHERE s.offering_id = o.id) AS sessions FROM offerings o WHERE o.title = $1`, [JD])
    expect(jd.days).toHaveLength(1)
    expect(jd.sessions).toBeGreaterThan(2)
  }, 120_000)
})
