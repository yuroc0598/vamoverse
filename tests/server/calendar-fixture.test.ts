import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { assertCalendarFixtureEnv, CALENDAR_FIXTURE_COACH, CALENDAR_FIXTURE_NOW, seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function fixtureEnv(options: { clock?: string | null; optIn?: boolean; db?: string } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', options.db ?? new URL(process.env.DATABASE_URL!).host)
  if (options.optIn !== false) vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  if (options.clock !== null) vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', options.clock ?? CALENDAR_FIXTURE_NOW)
}

type Item = { timeText: string; title: string; state: string; who: string; cancelled: boolean; place: string | null; notPaid: string | null }
type Day = { date: string; title: string; items: Item[] }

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
const samFootprint = () => db.query(`SELECT (SELECT count(*)::int FROM offerings o JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id WHERE u.email = 'sam@demo.vamoverse.app') AS offerings,
  (SELECT count(*)::int FROM sessions s JOIN providers p ON p.id = s.provider_id JOIN users u ON u.id = p.user_id WHERE u.email = 'sam@demo.vamoverse.app') AS sessions`)

async function alex(): Promise<Actor> {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [CALENDAR_FIXTURE_COACH])
  return (await loadActor(db, u.id))!
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('calendar fixture guard', () => {
  it('refuses without the self-play opt-in, without the exact sealed clock, and on a mismatched disposable database, writing nothing', async () => {
    const before = await footprint()
    for (const options of [{ optIn: false }, { clock: null }, { clock: '2026-12-01T00:26:00Z' }, { db: '127.0.0.1:1' }]) {
      vi.unstubAllEnvs()
      fixtureEnv(options)
      await expect(seedCalendarFixture()).rejects.toThrow(/refused, nothing written/)
      expect(await footprint()).toEqual(before)
    }
  })

  it('assertCalendarFixtureEnv accepts the sealed instant in any equal ISO spelling and nothing else', () => {
    fixtureEnv({ clock: '2026-12-01T00:25:00Z' })
    expect(() => assertCalendarFixtureEnv()).not.toThrow()
  })
})

describe('calendar fixture removal of the stock calendar', () => {
  it('refuses and writes nothing when Alex\'s stock footprint is not the stock seed\'s', async () => {
    fixtureEnv()
    const a = await alex() as Actor & { providerId: string }
    await db.query(`UPDATE offerings SET title = 'Something else' WHERE provider_id = $1 AND title = 'Cardio Tennis'`, [a.providerId])
    const before = await footprint()
    await expect(seedCalendarFixture()).rejects.toThrow(/not the stock seed/)
    expect(await footprint()).toEqual(before)
  })
})

describe('calendar fixture stage 1: Nov 30 and Dec 7', () => {
  it('removes only Alex\'s stock calendar, adds only fixture rows, is idempotent, and reads as the approved mock', async () => {
    fixtureEnv()
    const before = await footprint()
    const samBefore = await samFootprint()
    expect(await seedCalendarFixture()).toBe(true)
    const after = await footprint()
    expect(after.providers).toBe(before.providers)
    expect(after.users).toBe(before.users + 7)
    expect(after.offerings).toBeLessThan(before.offerings)
    expect(await samFootprint()).toEqual(samBefore)
    expect(await count(`SELECT count(*)::int AS n FROM events e JOIN providers p ON p.id = e.creator_provider_id JOIN users u ON u.id = p.user_id WHERE u.email = $1`, [CALENDAR_FIXTURE_COACH])).toBe(0)
    const written = await footprint()
    expect(await seedCalendarFixture()).toBe(false)
    expect(await footprint()).toEqual(written)

    const coach = await alex()
    const read = (await as(coach)('calendar.days', { from: '2026-11-29', to: '2026-12-13' })) as unknown as { today: string; title: string; timezone: string; days: Day[] }
    expect(read).toMatchObject({ today: '2026-11-30', title: 'Nov 29 – Dec 13', timezone: 'America/Los_Angeles' })
    const day = (d: string) => read.days.find((x) => x.date === d)!
    expect(day('2026-11-30').title).toBe('Today · Mon, Nov 30')
    expect(day('2026-12-01').title).toBe('Tomorrow · Tue, Dec 1')
    for (const date of ['2026-11-30', '2026-12-07']) {
      expect(day(date).items.map((i) => [i.timeText, i.title, i.who, i.state, i.cancelled, i.place, i.notPaid])).toEqual([
        ['5:00 – 6:00 PM', 'Private lesson', 'Maya Chen', 'confirmed', false, 'Fremont Tennis Center', null],
        ['7:00 – 8:30 PM', 'Adult Advanced Group (UTR 6–8)', '7 of 8', 'confirmed', false, 'Fremont Tennis Center', null],
      ])
    }
    expect(read.days.filter((d) => !['2026-11-30', '2026-12-07'].includes(d.date)).flatMap((d) => d.items)).toEqual([])
  })

  it('keeps the money truth underneath: Maya\'s Nov 30 lesson used a pack credit and her Dec 7 lesson was paid outside the app, every roster booking is paid, and the list read agrees on the days', async () => {
    fixtureEnv()
    await seedCalendarFixture()
    const rows = await db.query<{ date: string; title: string; paymentStatus: string; payMethod: string | null; n: number }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date, o.title, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod", count(*)::int AS n
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
       WHERE u.email = $1 GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3`, [CALENDAR_FIXTURE_COACH])
    expect(rows).toEqual([
      { date: '2026-11-30', title: 'Adult Advanced Group (UTR 6–8)', paymentStatus: 'paid_external', payMethod: 'venmo', n: 6 },
      { date: '2026-11-30', title: 'Adult Advanced Group (UTR 6–8)', paymentStatus: 'paid_external', payMethod: 'zelle', n: 1 },
      { date: '2026-11-30', title: 'Private lesson', paymentStatus: 'credit', payMethod: null, n: 1 },
      { date: '2026-12-07', title: 'Adult Advanced Group (UTR 6–8)', paymentStatus: 'paid_external', payMethod: 'venmo', n: 6 },
      { date: '2026-12-07', title: 'Adult Advanced Group (UTR 6–8)', paymentStatus: 'paid_external', payMethod: 'zelle', n: 1 },
      { date: '2026-12-07', title: 'Private lesson', paymentStatus: 'paid_external', payMethod: 'venmo', n: 1 },
    ])
    const list = (await as(await alex())('calendar.list', { from: '2026-11-29', to: '2026-12-13', timezone: 'America/Los_Angeles' })) as unknown as { today: string; items: { date: string; title: string }[] }
    expect(list.today).toBe('2026-11-30')
    expect(list.items.map((i) => [i.date, i.title])).toEqual([
      ['2026-11-30', 'Private lesson'], ['2026-11-30', 'Adult Advanced Group (UTR 6–8)'], ['2026-12-07', 'Private lesson'], ['2026-12-07', 'Adult Advanced Group (UTR 6–8)'],
    ])
  })
})
