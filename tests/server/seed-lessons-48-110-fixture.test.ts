import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from 'pg'
import { db, type Db } from '@/server/db'
import { runAs } from '@/server/commands/run'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { LESSONS_48_110_CARDS, seedLessons48110 } from '../../scripts/seed-lessons-48-110'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { addDays, weekdayOf } from '@/lib/time'

const accept = { acceptCancelledBookings: true }
const eight = LESSONS_48_110_CARDS.map((c) => c.title)

function guard() {
  const address = new URL(process.env.DATABASE_URL!)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', `${address.hostname}:${address.port}`)
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
}

async function alexActor(): Promise<Actor> {
  const [user] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'alex@demo.vamoverse.app'`)
  return (await loadActor(db, user.id))!
}

async function state() {
  const tables = await db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)
  const out: Record<string, { n: number; hash: string | null }> = {}
  for (const { t } of tables) {
    const [r] = await db.query<{ n: number; hash: string | null }>(`SELECT count(*)::int AS n, md5(string_agg(x::text, '|' ORDER BY x::text)) AS hash FROM "${t}" x`)
    out[t] = r
  }
  return out
}
const changedTables = (a: Awaited<ReturnType<typeof state>>, b: Awaited<ReturnType<typeof state>>) => Object.keys(b).filter((k) => a[k].hash !== b[k].hash)
const grew = (a: Awaited<ReturnType<typeof state>>, b: Awaited<ReturnType<typeof state>>) => Object.fromEntries(Object.keys(b).filter((k) => a[k].n !== b[k].n).map((k) => [k, b[k].n - a[k].n]))

const bookings = () => db.query<{ id: string; status: string; title: string; at: string }>(
  `SELECT b.id, b.status, o.title, s.starts_at::text AS at FROM bookings b JOIN offerings o ON o.id = b.offering_id JOIN sessions s ON s.id = b.session_id ORDER BY b.id`)

const REAL_NOW = '2026-12-09T00:00:00.000Z'

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(REAL_NOW), toFake: ['Date'] })
  const query = db.query
  vi.spyOn(db, 'query').mockImplementation(((sql: string, params?: unknown[]) => {
    return query(sql.replace(/\bnow\(\)/gi, `TIMESTAMPTZ '${REAL_NOW}'`), params)
  }) as Db['query'])
  const clientQuery = Client.prototype.query
  vi.spyOn(Client.prototype, 'query').mockImplementation((function (this: unknown, ...args: unknown[]) {
    if (typeof args[0] === 'string') args[0] = args[0].replace(/\bnow\(\)/gi, `TIMESTAMPTZ '${REAL_NOW}'`)
    return (clientQuery as (...a: unknown[]) => unknown).apply(this, args)
  }) as unknown as typeof Client.prototype.query)
  await resetDb()
  expect(await seed()).toBe(true)
  vi.mocked(db.query).mockClear()
}, 120_000)
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('Lessons 48/110 fixture', () => {
  it('refuses before querying anything without the disposable fixture opt-in', async () => {
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', '')
    const calls = vi.spyOn(db, 'query')
    try {
      await expect(seedLessons48110(accept)).rejects.toThrow(/fixture refused/)
      expect(calls).not.toHaveBeenCalled()
    } finally { calls.mockRestore() }
  })

  it('refuses before writing when a live credential or a non-disposable database is named', async () => {
    guard()
    const before = await state()
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fixture')
    await expect(seedLessons48110(accept)).rejects.toThrow(/fixture refused.*STRIPE_SECRET_KEY/)
    vi.unstubAllEnvs(); guard()
    vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', '127.0.0.1:1')
    await expect(seedLessons48110(accept)).rejects.toThrow(/fixture refused/)
    vi.unstubAllEnvs()
    expect(await state()).toEqual(before)
  })

  it('stops with nothing written when the product would cancel a booked lesson and that was not accepted', async () => {
    guard()
    const before = await state()
    await expect(seedLessons48110()).rejects.toThrow(/stopped, nothing written.*Junior Development \(10–14\).*cancelled/)
    expect(await state()).toEqual(before)
  })

  it('makes the real Current projection start with the eight contract cards in order, from the stock seed', async () => {
    guard()
    const alex = await alexActor()
    const before = await state()
    const bookingsBefore = await bookings()
    const result = await seedLessons48110(accept)
    expect(result.order).toEqual(eight)
    expect(result.changed.filter((c) => !c.startsWith('anchored'))).toEqual([
      'updated Small group lesson', 'moved Junior Development (10–14)', 'moved 3.5 Doubles Clinic', 'created Little Aces (6–9)',
      'created Adult Advanced Group (UTR 6–8)', 'moved Saturday Match Play', 'moved Cardio Tennis'])

    const { current } = await runAs(alex)('offerings.all', { kind: 'lessons' })
    expect(current.slice(0, 8).map((c) => c.title)).toEqual(eight)
    expect(current.slice(0, 8).every((c) => c.type === 'offering' && c.cancelLine === 'Free to cancel until 24 hours before')).toBe(true)
    expect(current.slice(0, 8).map((c) => (c.type === 'offering' ? c.factLines.join(' | ') : ''))).toEqual([
      '60 min · $90',
      'Group lesson · 2 players · $55 per player',
      'Group lesson · Juniors · weekly · up to 8 players · Tue/Thu 4–5:30 PM · $35 per player',
      'Group lesson · weekly · up to 8 players · Wed 6–7:30 PM · $40 per player',
      'Group lesson · Juniors · weekly · up to 6 players · Sun 9–10 AM · $30 per player',
      'Group lesson · weekly · up to 8 players · Mon 7–8:30 PM · $45 per player',
      'Group lesson · weekly · up to 8 players · Sat 11 AM–12:30 PM · $40 per player',
      'Group lesson · weekly · up to 10 players · Fri 6–7 PM · $25 per player',
    ])
    expect(current.slice(8).some((c) => eight.includes(c.title) && c.title !== 'Private lesson')).toBe(false)

    const rows = await db.query<{ id: string; title: string; wd: number[] | null; sd: string; st: string; future: number }>(
      `SELECT o.id, o.title, o.repeat_weekdays AS wd, o.start_date::text AS sd, to_char(o.start_time, 'HH24:MI') AS st,
         (SELECT count(*)::int FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day') AS future
       FROM offerings o WHERE o.id = ANY($1)`, [current.slice(0, 8).map((c) => c.id)])
    const specs = await db.query<{ title: string; kind: string; audience: string; capacity: number; price: number; wd: number[] | null; st: string; minutes: number; lsys: string | null; lmin: number | null; lmax: number | null }>(
      `SELECT title, kind, audience, capacity, price_cents AS price, repeat_weekdays AS wd, to_char(start_time, 'HH24:MI') AS st, duration_minutes AS minutes, level_system AS lsys, level_min AS lmin, level_max AS lmax FROM offerings WHERE id = ANY($1)`, [current.slice(0, 8).map((c) => c.id)])
    const expectedSpecs = [
      ['Private lesson', 'private', 'all', 1, 9000, [4, 6], '16:00', 60, null, null, null],
      ['Small group lesson', 'semi_private', 'adults', 2, 5500, null, '09:00', 60, null, null, null],
      ['Junior Development (10–14)', 'group', 'juniors', 8, 3500, [2, 4], '16:00', 90, null, null, null],
      ['3.5 Doubles Clinic', 'group', 'adults', 8, 4000, [3], '18:00', 90, 'ntrp', 3, 4],
      ['Little Aces (6–9)', 'group', 'juniors', 6, 3000, [0], '09:00', 60, null, null, null],
      ['Adult Advanced Group (UTR 6–8)', 'group', 'adults', 8, 4500, [1], '19:00', 90, 'utr', 6, 8],
      ['Saturday Match Play', 'group', 'adults', 8, 4000, [6], '11:00', 90, null, null, null],
      ['Cardio Tennis', 'group', 'adults', 10, 2500, [5], '18:00', 60, null, null, null],
    ] as const
    for (const [title, kind, audience, capacity, price, wd, st, minutes, lsys, lmin, lmax] of expectedSpecs) {
      expect(specs.find((x) => x.title === title), title).toMatchObject({ kind, audience, capacity, price, wd, st, minutes, lsys, lmin, lmax })
    }
    const ordered = eight.map((t) => rows.find((r) => r.title === t)!)
    for (const r of ordered) expect(r.future, r.title).toBeGreaterThan(0)
    const anchors = ordered.slice(1).map((r) => `${r.sd} ${r.st}`)
    expect([...anchors].sort()).toEqual(anchors)
    expect(new Set(anchors).size).toBe(anchors.length)
    for (const r of ordered.slice(1).filter((x) => x.wd)) expect(r.wd, r.title).toContain(weekdayOf(r.sd))
    expect(weekdayOf(ordered[1].sd)).toBe(6)
    const [firstOther] = await db.query<{ sd: string }>(
      `SELECT min(o.start_date)::text AS sd FROM offerings o WHERE o.id <> ALL($1) AND o.status = 'active' AND EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.ends_at > now())`, [ordered.map((r) => r.id)])
    expect(ordered[1].sd > addDays(firstOther.sd, -28)).toBe(true)

    const after = await state()
    const bookingsAfter = await bookings()
    expect(bookingsAfter).toHaveLength(bookingsBefore.length)
    const was = new Map(bookingsBefore.map((b) => [b.id, b]))
    const flipped = bookingsAfter.filter((b) => was.get(b.id)!.status !== b.status)
    expect(flipped.map((b) => `${b.title}: ${was.get(b.id)!.status} -> ${b.status}`)).toEqual(['Junior Development (10–14): confirmed -> cancelled'])
    // Build 78 (2): repeating series get no whole-series chat (offeringThread
    // refuses them) and offerings.create makes no threads; per-date chats
    // open only on booking/announce. The two created series are unbooked, so
    // the fixture grows no conversation rows.
    expect(Object.keys(grew(before, after)).sort()).toEqual(['notifications', 'offerings', 'series_skips', 'sessions'])
    expect(grew(before, after)).toMatchObject({ notifications: 9, offerings: 2 })
    const members = await db.query<{ name: string }>(`SELECT u.display_name AS name FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id IN (SELECT id FROM conversations WHERE offering_id IN (SELECT id FROM offerings WHERE title = ANY($1)))`, [['Little Aces (6–9)', 'Adult Advanced Group (UTR 6–8)']])
    expect(members.map((m) => m.name)).toEqual([])
    expect((await db.query(`SELECT 1 FROM series_skips WHERE reason = 'event' AND detail = 'Fremont Open'`))).toHaveLength(2)
    expect(changedTables(before, after).filter((t) => !['bookings', 'conversation_members', 'conversations', 'notifications', 'offerings', 'series_skips', 'sessions', 'availability_exceptions', 'rate_limits'].includes(t))).toEqual([])
  })

  it('orders against the earliest other stock card: when an unrelated card is moved earlier, the eight still sort before it', async () => {
    guard()
    const alex = await alexActor()
    await db.query(`UPDATE offerings SET start_date = start_date - 2 WHERE title = 'Junior small group'`)
    const [early] = await db.query<{ at: string }>(`SELECT start_date::text || ' ' || to_char(start_time, 'HH24:MI') AS at FROM offerings WHERE title = 'Junior small group'`)
    const result = await seedLessons48110(accept)
    expect(result.order).toEqual(eight)
    const { current } = await runAs(alex)('offerings.all', { kind: 'lessons' })
    expect(current.slice(0, 8).map((c) => c.title)).toEqual(eight)
    const anchors = await db.query<{ at: string }>(`SELECT start_date::text || ' ' || to_char(start_time, 'HH24:MI') AS at FROM offerings WHERE title = ANY($1) AND title <> 'Private lesson'`, [eight])
    expect(anchors.every((a) => a.at < early.at)).toBe(true)
  })

  it('keeps the stock Private lesson, the cancellation policy and every unrelated stock offering exactly as they were', async () => {
    guard()
    const before = await db.query<{ title: string; row: string }>(`SELECT title, o::text AS row FROM offerings o WHERE title <> ALL($1) AND id NOT IN (SELECT id FROM offerings WHERE title = ANY($2)) ORDER BY id`, [eight, eight])
    const policy = await db.query(`SELECT cancel_window_hours, late_cancel_fee_pct, no_show_fee_pct FROM providers WHERE cancel_window_hours IS NOT NULL ORDER BY id`)
    const priv = (await db.query<{ row: string }>(`SELECT o::text AS row FROM offerings o WHERE title = 'Private lesson' AND kind = 'private'`))[0].row
    const sessionsOf = () => db.query<{ row: string }>(`SELECT s::text AS row FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title <> ALL($1) ORDER BY s.id`, [eight])
    const bookingsOf = () => db.query<{ row: string }>(`SELECT b::text AS row FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE o.title <> ALL($1) ORDER BY b.id`, [eight])
    const [sessionsBefore, bookingsBefore] = [await sessionsOf(), await bookingsOf()]
    await seedLessons48110(accept)
    expect((await sessionsOf()).map((r) => r.row)).toEqual(sessionsBefore.map((r) => r.row))
    expect((await bookingsOf()).map((r) => r.row)).toEqual(bookingsBefore.map((r) => r.row))
    const after = await db.query<{ title: string; row: string }>(`SELECT title, o::text AS row FROM offerings o WHERE title <> ALL($1) AND id NOT IN (SELECT id FROM offerings WHERE title = ANY($2)) ORDER BY id`, [eight, eight])
    expect(after.map((r) => r.title)).toEqual(before.map((r) => r.title))
    expect(after.map((r) => r.row)).toEqual(before.map((r) => r.row))
    expect(await db.query(`SELECT cancel_window_hours, late_cancel_fee_pct, no_show_fee_pct FROM providers WHERE cancel_window_hours IS NOT NULL ORDER BY id`)).toEqual(policy)
    expect((await db.query<{ row: string }>(`SELECT o::text AS row FROM offerings o WHERE title = 'Private lesson' AND kind = 'private'`))[0].row).toBe(priv)
  })

  it('is idempotent: a second run, with or without the acceptance, changes nothing and returns the same cards', async () => {
    guard()
    const first = await seedLessons48110(accept)
    const settled = await state()
    const again = await seedLessons48110(accept)
    expect(again.changed).toEqual([])
    expect(again.order).toEqual(first.order)
    expect(again.facts).toEqual(first.facts)
    expect(await state()).toEqual(settled)
    const bare = await seedLessons48110()
    expect(bare.changed).toEqual([])
    expect(await state()).toEqual(settled)
  })

  it('refuses on readback when the projected cancellation line stops saying 24 hours, even though the stored policy passed the check before the first write', async () => {
    guard()
    const alex = await alexActor()
    const [policy] = await db.query<{ hours: number }>(`SELECT cancel_window_hours AS hours FROM providers WHERE id = $1`, [alex.providerId])
    expect(policy.hours).toBe(24)
    await db.query(`CREATE FUNCTION zz_widen_window() RETURNS trigger AS $$ BEGIN UPDATE providers SET cancel_window_hours = 12 WHERE id = NEW.provider_id; RETURN NEW; END $$ LANGUAGE plpgsql`)
    await db.query(`CREATE TRIGGER zz_widen_window AFTER INSERT ON offerings FOR EACH ROW EXECUTE FUNCTION zz_widen_window()`)
    try {
      await expect(seedLessons48110(accept)).rejects.toThrow(/readback Private lesson changed the cancellation policy/)
      const { current } = await runAs(alex)('offerings.all', { kind: 'lessons' })
      const lead = current.find((c) => c.title === 'Private lesson')
      expect(lead?.type === 'offering' && lead.cancelLine).toBe('Free to cancel until 12 hours before')
    } finally {
      await db.query(`DROP TRIGGER zz_widen_window ON offerings`)
      await db.query(`DROP FUNCTION zz_widen_window()`)
    }
  })

  it('stops with nothing written when a stock card is missing, ambiguous, or the cancellation policy differs', async () => {
    guard()
    const alex = await alexActor()
    const base = await state()
    await db.query(`UPDATE offerings SET status = 'archived' WHERE title = 'Saturday Match Play'`)
    const missing = await state()
    await expect(seedLessons48110(accept)).rejects.toThrow(/needs the stock Saturday Match Play/)
    expect(await state()).toEqual(missing)
    await db.query(`UPDATE offerings SET status = 'active' WHERE title = 'Saturday Match Play'`)
    expect(await state()).toEqual(base)
    await db.query(`INSERT INTO offerings (id, provider_id, title, kind, audience, capacity, price_cents, pay_methods, start_date, start_time, duration_minutes, timezone, repeat_weekdays, court_id, status, visibility)
      SELECT 'off_dup_cardio', provider_id, title, kind, audience, capacity, price_cents, pay_methods, start_date, start_time, duration_minutes, timezone, repeat_weekdays, court_id, status, visibility FROM offerings WHERE title = 'Cardio Tennis'`)
    const dup = await state()
    await expect(seedLessons48110(accept)).rejects.toThrow(/ambiguous: more than one Cardio Tennis/)
    expect(await state()).toEqual(dup)
    await db.query(`DELETE FROM offerings WHERE id = 'off_dup_cardio'`)
    await db.query(`UPDATE providers SET cancel_window_hours = 12 WHERE id = $1`, [alex.providerId])
    const policy = await state()
    await expect(seedLessons48110(accept)).rejects.toThrow(/24-hour cancellation policy/)
    expect(await state()).toEqual(policy)
  })
})
