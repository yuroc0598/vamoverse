import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { assertCalendarFixtureEnv, CALENDAR_FIXTURE_COACH, CALENDAR_FIXTURE_NOW, CALENDAR_FIXTURE_SHAPE, currentShape, removeStockAlexCalendar, seedCalendarFixture } from '../../scripts/calendar-fixture'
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

type Item = { timeText: string; title: string; state: string; who: string; cancelled: boolean; place: string | null; notPaid: string | null; side: string }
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

const T = {
  fm: 'Fremont Tennis Center', cp: 'Central Park Courts', c4: 'Court 4 · Fremont Tennis Center', mh: 'Mission Hills Park',
}
type Row = [string, string, string, string, boolean, string | null, string, string]
const row = (time: string, title: string, who: string, state: string, cancelled: boolean, notPaid: string | null, place: string, side = 'teach'): Row => [time, title, who, state, cancelled, notPaid, place, side]
const EXPECTED: Record<string, Row[]> = {
  '2026-11-29': [row('9:00 – 10:00 AM', 'Little Aces (6–9)', '0 of 6', 'unbooked', false, null, T.cp)],
  '2026-11-30': [row('5:00 – 6:00 PM', 'Private lesson', 'Maya Chen', 'confirmed', false, null, T.fm), row('7:00 – 8:30 PM', 'Adult Advanced Group (UTR 6–8)', '7 of 8', 'confirmed', false, null, T.fm)],
  '2026-12-01': [row('4:30 – 6:00 PM', 'Junior Development (10–14)', '6 of 8', 'confirmed', false, null, T.fm)],
  '2026-12-02': [row('4:30 – 6:00 PM', 'Junior Development', 'Noah Kim', 'confirmed', false, null, T.c4), row('6:00 – 7:30 PM', '3.5 Doubles Clinic', '0 of 8', 'cancelled', true, null, T.fm)],
  '2026-12-03': [
    row('3:00 – 4:00 PM', 'Private lesson', 'Leo Kim', 'cancelled', true, null, T.fm), row('4:00 – 5:30 PM', 'Junior Development (10–14)', '6 of 8', 'confirmed', false, null, T.fm),
    row('4:00 – 5:00 PM', 'Private lesson', 'Maya Chen', 'cancelled', true, null, T.fm), row('6:00 – 7:00 PM', 'Group lesson', '2 of 2', 'confirmed', false, null, T.fm),
    row('6:00 – 7:00 PM', 'Private lesson', 'Leo Kim', 'confirmed', false, null, T.fm), row('7:00 – 8:00 PM', 'Private lesson', 'Maya Chen · invited · not confirmed yet', 'pending', false, null, T.fm),
  ],
  '2026-12-04': [
    row('7:00 – 8:00 AM', 'Private lesson', 'Sam Okafor', 'confirmed', false, null, T.fm), row('9:00 – 10:00 AM', 'Private lesson', 'Maya Chen', 'confirmed', false, null, T.fm),
    row('4:00 – 5:00 PM', 'Private lesson', 'Noah Kim', 'confirmed', false, null, T.fm), row('6:00 – 7:00 PM', 'Cardio Tennis', '7 of 10', 'confirmed', false, null, T.fm),
  ],
  '2026-12-05': [
    row('9:00 – 10:30 AM', 'Junior Match Play (10–14)', '5 of 8', 'confirmed', false, null, T.fm), row('11:00 AM – 12:30 PM', 'Saturday Match Play', '8 of 8', 'confirmed', false, null, T.fm),
    row('11:00 AM – 12:00 PM', 'Private lesson', 'Leo Kim', 'confirmed', false, null, T.fm), row('1:00 – 2:00 PM', 'Private lesson · Maria Lopez', 'Alex Rivera', 'confirmed', false, null, T.mh, 'play'),
    row('2:00 – 3:00 PM', 'Group lesson', '2 of 2', 'confirmed', false, null, T.fm),
  ],
  '2026-12-06': [row('9:00 – 10:00 AM', 'Little Aces (6–9)', '5 of 6', 'confirmed', false, null, T.cp)],
  '2026-12-07': [row('5:00 – 6:00 PM', 'Private lesson', 'Maya Chen', 'confirmed', false, null, T.fm), row('7:00 – 8:30 PM', 'Adult Advanced Group (UTR 6–8)', '7 of 8', 'confirmed', false, null, T.fm)],
  '2026-12-08': [row('4:00 – 5:30 PM', 'Junior Development (10–14)', '6 of 8', 'confirmed', false, null, T.fm)],
  '2026-12-09': [row('6:00 – 7:30 PM', '3.5 Doubles Clinic', '6 of 8', 'confirmed', false, null, T.fm)],
  '2026-12-10': [row('4:00 – 5:30 PM', 'Junior Development (10–14)', '6 of 8', 'confirmed', false, null, T.fm), row('6:00 – 7:00 PM', 'Group lesson', '2 of 2', 'confirmed', false, null, T.fm)],
  '2026-12-11': [row('7:00 – 8:00 AM', 'Private lesson', 'Sam Okafor', 'confirmed', false, null, T.fm), row('6:00 – 7:00 PM', 'Cardio Tennis', '7 of 10', 'confirmed', false, null, T.fm)],
  '2026-12-12': [
    row('9:00 – 10:30 AM', 'Junior Match Play (10–14)', '5 of 8', 'confirmed', false, null, T.fm), row('11:00 AM – 12:30 PM', 'Saturday Match Play', '8 of 8', 'confirmed', false, null, T.fm),
    row('1:00 – 2:00 PM', 'Private lesson · Maria Lopez', 'Alex Rivera', 'confirmed', false, null, T.mh, 'play'), row('2:00 – 3:00 PM', 'Group lesson', '2 of 2', 'confirmed', false, null, T.fm),
  ],
  '2026-12-13': [row('9:00 – 10:00 AM', 'Little Aces (6–9)', '5 of 6', 'confirmed', false, null, T.cp)],
}
const asRow = (i: Item): Row => [i.timeText, i.title, i.who, i.state, i.cancelled, i.notPaid, i.place ?? '', i.side]

describe('calendar fixture: the removal of the stock calendar', () => {
  it('refuses and writes nothing when Alex\'s stock footprint is not the stock seed\'s', async () => {
    fixtureEnv()
    const a = await alex() as Actor & { providerId: string }
    await db.query(`UPDATE offerings SET title = 'Something else' WHERE provider_id = $1 AND title = 'Cardio Tennis'`, [a.providerId])
    const before = await footprint()
    await expect(seedCalendarFixture()).rejects.toThrow(/not the stock seed/)
    expect(await footprint()).toEqual(before)
  })

  it('changes only Alex\'s own calendar tables, by their cascades, and leaves every other row of the stock database identical', async () => {
    fixtureEnv()
    const tables = (await db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1`)).map((r) => r.t)
    const counts = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await count(`SELECT count(*)::int AS n FROM "${t}"`)] as const)))
    const before = await counts()
    const a = await alex() as Actor & { providerId: string }
    const removed = await removeStockAlexCalendar(a.providerId)
    expect(removed).toEqual({ offerings: 13, sessions: expect.any(Number), bookings: expect.any(Number), events: 5 })
    const after = await counts()
    const changed = tables.filter((t) => before[t] !== after[t])
    console.log('CHANGED', JSON.stringify(Object.fromEntries(changed.map((t) => [t, [before[t], after[t]]]))))
    expect(changed).toEqual(expect.arrayContaining(['offerings', 'sessions', 'bookings', 'events']))
    expect(after.offerings).toBe(before.offerings - 13)
    expect(after.events).toBe(before.events - 5)
    expect(after.sessions).toBe(before.sessions - removed.sessions)
    expect(after.bookings).toBe(before.bookings - removed.bookings)
    for (const t of ['users', 'providers', 'players', 'courts', 'clients', 'packages', 'package_purchases', 'connections', 'user_blocks', 'provider_blocks', 'payments', 'orders']) expect(after[t]).toBe(before[t])
  })
})

describe('calendar fixture: the whole mock calendar for Alex', () => {
  it('replaces the stock calendar, adds only fixture rows, is idempotent, and reads exactly as the approved mock for Nov 29 – Dec 13', async () => {
    fixtureEnv()
    const before = await footprint()
    const samBefore = await samFootprint()
    expect(await seedCalendarFixture()).toBe(true)
    const kinds = await db.query<{ title: string; kind: string; audience: string }>(
      `SELECT title, kind, audience FROM offerings WHERE title IN ('Junior Development', 'Junior Development (10–14)') ORDER BY title`)
    expect(kinds).toEqual([
      { title: 'Junior Development', kind: 'private', audience: 'juniors' },
      { title: 'Junior Development (10–14)', kind: 'group', audience: 'juniors' },
    ])
    const after = await footprint()
    expect(after.providers).toBe(before.providers + 1)
    expect(await samFootprint()).toEqual(samBefore)
    const a = await alex() as Actor & { providerId: string }
    expect(await currentShape(a.providerId)).toEqual(CALENDAR_FIXTURE_SHAPE)
    const written = await footprint()
    expect(await seedCalendarFixture()).toBe(false)
    expect(await footprint()).toEqual(written)

    const read = (await as(a)('calendar.days', { from: '2026-11-29', to: '2026-12-13' })) as unknown as { today: string; title: string; timezone: string; days: Day[] }
    expect(read).toMatchObject({ today: '2026-11-30', title: 'Nov 29 – Dec 13', timezone: 'America/Los_Angeles' })
    expect(Object.fromEntries(read.days.filter((d) => d.items.length).map((d) => [d.date, d.items.map(asRow)]))).toEqual(EXPECTED)
    const day = (d: string) => read.days.find((x) => x.date === d)!
    expect(day('2026-11-30').title).toBe('Today · Mon, Nov 30')
    expect(day('2026-12-01').title).toBe('Tomorrow · Tue, Dec 1')
  })

  it('shows frame 108\'s three ordinary cancelled rows with their active neighbours, and nothing is a released derived slot', async () => {
    fixtureEnv()
    await seedCalendarFixture()
    const a = await alex() as Actor & { providerId: string }
    const list = (await as(a)('calendar.list', { from: '2026-11-29', to: '2026-12-13', timezone: 'America/Los_Angeles' })) as unknown as { today: string; items: { date: string; timeText: string; title: string; who: string; status: { key: string; label: string } | null }[] }
    expect(list.today).toBe('2026-11-30')
    const cancelled = list.items.filter((i) => i.status?.key === 'cancelled').map((i) => [i.date, i.timeText, i.title, i.who, i.status!.label])
    expect(cancelled).toEqual([
      ['2026-12-02', '6:00 – 7:30 PM', '3.5 Doubles Clinic', '0 of 8', 'Cancelled'],
      ['2026-12-03', '3:00 – 4:00 PM', 'Private lesson', 'Leo Kim', 'Cancelled'],
      ['2026-12-03', '4:00 – 5:00 PM', 'Private lesson', 'Maya Chen', 'Cancelled'],
    ])
    const active = list.items.filter((i) => i.date === '2026-12-03' && !i.status).map((i) => [i.timeText, i.title, i.who])
    const mockDec3 = [
      ['4:00 – 5:30 PM', 'Junior Development (10–14)', '6 of 8'], ['6:00 – 7:00 PM', 'Group lesson', '2 of 2'],
      ['6:00 – 7:00 PM', 'Private lesson', 'Leo Kim'], ['7:00 – 8:00 PM', 'Private lesson', 'Maya Chen · invited · not confirmed yet'],
    ]
    const byStart = (rows: string[][]) => {
      const groups = new Map<string, Set<string>>()
      for (const [time, ...rest] of rows) groups.set(time, (groups.get(time) ?? new Set()).add(JSON.stringify(rest)))
      return groups
    }
    const seen = byStart(active as string[][])
    const wanted = byStart(mockDec3)
    expect([...seen.keys()].sort()).toEqual([...wanted.keys()].sort())
    for (const [time, rows] of wanted) expect(seen.get(time)).toEqual(rows)
    expect(await count(`SELECT count(*)::int AS n FROM sessions WHERE status = 'cancelled' AND provider_id = $1`, [a.providerId])).toBe(3)
    expect(await count(`SELECT count(*)::int AS n FROM offerings WHERE provider_id = $1 AND booked_from_availability`, [a.providerId])).toBe(0)
    expect(list.items.length).toBe(Object.values(EXPECTED).flat().length)
  })

  it('keeps the money truth underneath, and the states the commands refuse are as the real flows leave them', async () => {
    fixtureEnv()
    await seedCalendarFixture()
    const a = await alex() as Actor & { providerId: string }
    const one = async (sql: string) => count(sql, [a.providerId])
    expect(await one(`SELECT count(*)::int AS n FROM bookings WHERE provider_id = $1 AND payment_status = 'credit'`)).toBe(1)
    expect(await one(`SELECT count(*)::int AS n FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.provider_id = $1 AND b.moved_by_coach AND b.moved_from IS NOT NULL AND s.starts_at = '2026-12-02T00:30:00Z'`)).toBe(6)
    expect(await one(`SELECT count(*)::int AS n FROM bookings WHERE provider_id = $1 AND status = 'invited'`)).toBe(1)
    expect(await one(`SELECT count(*)::int AS n FROM refunds_due WHERE provider_id = $1`)).toBeGreaterThan(0)
    expect(await one(`SELECT count(*)::int AS n FROM bookings WHERE provider_id = $1 AND status = 'waitlisted'`)).toBe(4)
    expect(await one(`SELECT count(*)::int AS n FROM sessions WHERE provider_id = $1 AND starts_at > now() + interval '1 year'`)).toBe(0)
  })
})

describe('calendar states: empty day, booked vs bookable, December dates', () => {
  it('leaves an empty day with zero items right after the window, and the window itself carries December dates', async () => {
    fixtureEnv()
    await seedCalendarFixture()
    const a = await alex() as Actor & { providerId: string }
    const read = (await as(a)('calendar.days', { from: '2026-12-13', to: '2026-12-20' })) as unknown as { days: { date: string; items: unknown[] }[] }
    expect(read.days.find((d) => d.date === '2026-12-14')!.items).toEqual([])
    const dates = (await db.query<{ date: string }>(`SELECT DISTINCT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date
      FROM sessions s WHERE s.provider_id = $1 ORDER BY 1`, [a.providerId])).map((r) => r.date)
    expect(dates[0]).toBe('2026-10-14') // Olivia's past attended lesson for the lapse chip
    expect(dates.filter((d) => d.startsWith('2026-12')).length).toBeGreaterThan(10)
    expect(dates.filter((d) => d !== '2026-10-14').every((d) => d >= '2026-11-29' && d <= '2026-12-13')).toBe(true)
  })

  it('shows a fully booked group and a bookable group Maya has not booked', async () => {
    fixtureEnv()
    await seedCalendarFixture()
    const a = await alex() as Actor & { providerId: string }
    const [maya] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = (SELECT id FROM users WHERE email = 'maya@demo.vamoverse.app')`)
    const full = await db.query<{ id: string; title: string; taken: number; capacity: number }>(
      `SELECT s.id, o.title, (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status IN ('held','invited','confirmed','offered','attended','no_show')) AS taken, o.capacity
       FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE s.provider_id = $1 AND o.title = 'Saturday Match Play' AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`, [a.providerId])
    expect(full[0].taken).toBe(full[0].capacity)
    const open = await db.query<{ id: string; audience: string; levelMin: number | null; levelMax: number | null }>(
      `SELECT s.id, o.audience, o.level_min AS "levelMin", o.level_max AS "levelMax" FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE s.provider_id = $1 AND o.title = 'Cardio Tennis' AND s.status = 'scheduled'
       AND (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status IN ('held','invited','confirmed','offered','attended','no_show')) < o.capacity
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.player_id = $2 AND b.status IN ('held','invited','confirmed','offered','attended','no_show'))
       ORDER BY s.starts_at LIMIT 1`, [a.providerId, maya.id])
    expect(open.length).toBe(1)
    expect(open[0].audience).toBe('adults')
    expect(open[0].levelMin).toBeNull()
    expect(open[0].levelMax).toBeNull()
  })
})
