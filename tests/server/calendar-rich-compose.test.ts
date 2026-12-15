import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { CALENDAR_FIXTURE_COACH, CALENDAR_FIXTURE_NOW, CALENDAR_FIXTURE_SHAPE, campWindowDays, currentShape, RICH_FIXTURE_SHAPE, seedCalendarFixture, seedRichStates } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function fixtureEnv() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY'])
    vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', CALENDAR_FIXTURE_NOW)
}

const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const footprint = async () => ({
  users: await count(`SELECT count(*)::int AS n FROM users`),
  providers: await count(`SELECT count(*)::int AS n FROM providers`),
  offerings: await count(`SELECT count(*)::int AS n FROM offerings`),
  sessions: await count(`SELECT count(*)::int AS n FROM sessions`),
  bookings: await count(`SELECT count(*)::int AS n FROM bookings`),
  payments: await count(`SELECT count(*)::int AS n FROM payments`),
  messages: await count(`SELECT count(*)::int AS n FROM messages`),
})

async function alex(): Promise<Actor> {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [CALENDAR_FIXTURE_COACH])
  return (await loadActor(db, u.id))!
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('seedRichStates composes world, clinic thread, Money and managed child', () => {
  it('carries all four states, matches the merged shape, and a second run writes nothing', async () => {
    fixtureEnv()
    const first = await seedRichStates({ avoidDays: campWindowDays() })
    expect(first.posted).toBe(3)
    const a = await alex() as Actor & { providerId: string }
    const [alexProvider] = await db.query<{ id: string }>(`SELECT id FROM providers WHERE user_id = $1`, [a.userId])
    expect(await currentShape(alexProvider.id)).toEqual(RICH_FIXTURE_SHAPE)
    const days = (await as(a)('calendar.days', { from: '2026-12-09', to: '2026-12-10' })) as unknown as {
      days: { date: string; items: { title: string }[] }[]
    }
    type Item = { timeText: string; title: string; who: string; state: string; cancelled: boolean; notPaid: string | null; place: string | null; side: string }
    type Row = [string, string, string, string, boolean, string | null, string, string]
    const asRow = (i: Item): Row => [i.timeText, i.title, i.who, i.state, i.cancelled, i.notPaid, i.place ?? '', i.side]
    const byDate = Object.fromEntries(days.days.filter((d) => (d.items as Item[]).length)
      .map((d) => [d.date, (d.items as Item[]).map(asRow)])) as Record<string, Row[]>
    expect(byDate['2026-12-09']).toEqual([
      ['10:00 – 11:00 AM', 'Card checkout lesson', 'Maya Chen', 'pending', false, null, 'Fremont Tennis Center', 'teach'],
      ['12:00 – 1:00 PM', 'Card paid lesson', 'Maya Chen', 'confirmed', false, null, 'Fremont Tennis Center', 'teach'],
      // Build #11 seed drop: Dec-9 5–6 PM open private (272 reschedule slot).
      ['5:00 – 6:00 PM', 'Private lesson', 'No one booked yet', 'unbooked', false, null, 'Fremont Tennis Center', 'teach'],
      ['6:00 – 7:30 PM', '3.5 Doubles Clinic', '6 of 8', 'confirmed', false, null, 'Fremont Tennis Center', 'teach'],
    ])
    expect(byDate['2026-12-10']).toEqual([
      ['2:00 – 3:00 PM', 'Guardian juniors group', '2 of 4', 'confirmed', false, null, 'Fremont Tennis Center', 'teach'],
      ['4:00 – 5:30 PM', 'Junior Development (10–14)', '6 of 8', 'confirmed', false, null, 'Fremont Tennis Center', 'teach'],
      ['6:00 – 7:00 PM', 'Group lesson', '2 of 2', 'confirmed', false, null, 'Fremont Tennis Center', 'teach'],
    ])
    const kids = await db.query<{ name: string }>(
      `SELECT display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY display_name`, [first.child.guardianId])
    expect(kids.map((k) => k.name)).toEqual(['Quinn Young', 'Robin Young'])
    const before = await footprint()
    const second = await seedRichStates({ avoidDays: campWindowDays() })
    expect(second.threadId).toBe(first.threadId)
    expect(second.posted).toBe(0)
    expect(second.money).toEqual(first.money)
    expect(second.child).toEqual(first.child)
    expect(await currentShape(alexProvider.id)).toEqual(RICH_FIXTURE_SHAPE)
    expect(await footprint()).toEqual(before)
  }, 120_000)

  it('upgrades a world-only database to the full rich shape instead of throwing', async () => {
    fixtureEnv()
    expect(await seedCalendarFixture()).toBe(true)
    const a = await alex() as Actor & { providerId: string }
    expect(await currentShape(a.providerId)).toEqual(CALENDAR_FIXTURE_SHAPE)
    const composed = await seedRichStates({ avoidDays: campWindowDays() })
    expect(composed.posted).toBe(3)
    expect(await currentShape(a.providerId)).toEqual(RICH_FIXTURE_SHAPE)
  }, 120_000)

  it('refuses a partially composed database and names the fresh-database reset (no upgrade in place)', async () => {
    fixtureEnv()
    await seedRichStates({ avoidDays: campWindowDays() })
    await db.query(`DELETE FROM offerings WHERE title = 'Card paid lesson'`)
    await expect(seedRichStates()).rejects.toThrow(/fresh disposable database/)
  }, 120_000)
})
