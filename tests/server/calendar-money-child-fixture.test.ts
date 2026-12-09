import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { MONEY_CHILD_SHAPE, seedManagedChild, seedMoneyStates } from '../../scripts/calendar-fixture'
import { seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function env() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
}

async function snapshot() {
  const tables = await db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)
  const out: Record<string, string> = {}
  for (const { t } of tables) out[t] = (await db.query<{ h: string | null }>(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM "${t}" x`))[0].h ?? ''
  return out
}

async function actorByEmail(email: string): Promise<Actor> {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  return (await loadActor(db, u.id))!
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  env()
  expect(await seedCalendarFixture()).toBe(true)
}, 240_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('money states + managed child (BE2 slice of the rich seed)', () => {
  it('refuses before any query without the disposable fixture opt-in', async () => {
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', '')
    const calls = vi.spyOn(db, 'query')
    try {
      await expect(seedMoneyStates()).rejects.toThrow(/refused, nothing written/)
      await expect(seedManagedChild()).rejects.toThrow(/refused, nothing written/)
      expect(calls).not.toHaveBeenCalled()
    } finally { calls.mockRestore() }
  })

  it('adds one open card checkout and one completed card payment with exact row states', async () => {
    const { openSessionId, paidSessionId } = await seedMoneyStates()
    const [maya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const open = await db.query<{ status: string; ps: string; pm: string; by: string }>(
      `SELECT status, payment_status AS ps, pay_method AS pm, booked_by_user_id AS by FROM bookings WHERE session_id = $1`, [openSessionId])
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ status: 'held', ps: 'due', pm: 'card', by: maya.id })
    const openPay = await db.query<{ status: string; amt: number }>(`SELECT status, amount_cents AS amt FROM payments WHERE booking_id = (SELECT id FROM bookings WHERE session_id = $1)`, [openSessionId])
    expect(openPay).toEqual([{ status: 'pending', amt: 9000 }])
    const paid = await db.query<{ ps: string; by: string }>(`SELECT payment_status AS ps, booked_by_user_id AS by FROM bookings WHERE session_id = $1`, [paidSessionId])
    expect(paid).toHaveLength(1)
    expect(paid[0]).toMatchObject({ ps: 'paid', by: maya.id })
    const paidPay = await db.query<{ status: string }>(`SELECT status FROM payments WHERE booking_id = (SELECT id FROM bookings WHERE session_id = $1)`, [paidSessionId])
    expect(paidPay.length).toBeGreaterThan(0)
    expect(paidPay.every((p) => p.status !== 'pending')).toBe(true)
  })

  it('adds a guardian with two login-less juniors, tiers and paid guardian bookings', async () => {
    const { guardianId, quinnId, robinId } = await seedManagedChild()
    const [guardian] = await db.query<{ name: string }>(`SELECT display_name AS name FROM users WHERE id = $1`, [guardianId])
    expect(guardian.name).toBe('Paula Young')
    const kids = await db.query<{ id: string; name: string; user: string | null; guardian: string | null; tier: string | null }>(
      `SELECT id, display_name AS name, user_id AS user, guardian_user_id AS guardian, tier FROM players WHERE id = ANY($1) ORDER BY display_name`, [[quinnId, robinId]])
    expect(kids.map((k) => [k.name, k.user, k.guardian, k.tier])).toEqual([
      ['Quinn Young', null, guardianId, 'green_ball'],
      ['Robin Young', null, guardianId, 'orange_ball'],
    ])
    const states = await db.query<{ name: string; status: string; ps: string; by: string }>(
      `SELECT p.display_name AS name, b.status, b.payment_status AS ps, b.booked_by_user_id AS by FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.player_id = ANY($1) ORDER BY p.display_name`, [[quinnId, robinId]])
    expect(states).toEqual([
      { name: 'Quinn Young', status: 'confirmed', ps: 'paid_external', by: guardianId },
      { name: 'Robin Young', status: 'confirmed', ps: 'paid_external', by: guardianId },
    ])
  })

  it('reads back through the real routes: the sessions on the calendar, the guardian family side, and the guardian history', async () => {
    const { openSessionId, paidSessionId } = await seedMoneyStates()
    const { guardianId, quinnId, robinId } = await seedManagedChild()
    const alex = await actorByEmail('alex@demo.vamoverse.app')
    const days = (await as(alex)('calendar.days', { from: '2026-12-09', to: '2026-12-10' })) as unknown as { days: { date: string; items: { title: string; timeText: string }[] }[] }
    const slim = (date: string) => days.days.find((d) => d.date === date)!.items.map((i) => ({ title: i.title, timeText: i.timeText }))
    expect(slim('2026-12-09')).toEqual([
      { title: 'Card checkout lesson', timeText: '10:00 – 11:00 AM' },
      { title: 'Card paid lesson', timeText: '12:00 – 1:00 PM' },
      { title: '3.5 Doubles Clinic', timeText: '6:00 – 7:30 PM' },
    ])
    expect(slim('2026-12-10')).toEqual([
      { title: 'Guardian juniors group', timeText: '2:00 – 3:00 PM' },
      { title: 'Junior Development (10–14)', timeText: '4:00 – 5:30 PM' },
      { title: 'Group lesson', timeText: '6:00 – 7:00 PM' },
    ])
    const [paula] = await db.query<{ id: string }>(`SELECT id FROM users WHERE id = $1`, [guardianId])
    const guardian = (await loadActor(db, paula.id))!
    const list = (await as(guardian)('calendar.list', { from: '2026-12-09', to: '2026-12-11', timezone: 'America/Los_Angeles' })) as unknown as { items: { date: string; title: string; who: string | null; whose: { label: string } }[] }
    const kidRows = list.items.filter((i) => i.date === '2026-12-10')
    expect(kidRows.map((i) => [i.title, i.whose.label]).sort()).toEqual([['Guardian juniors group', 'Quinn'], ['Guardian juniors group', 'Robin']])
    const groupSession = (await db.query<{ id: string }>(`SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = 'Guardian juniors group'`))[0].id
    for (const playerId of [quinnId, robinId]) {
      const past = (await as(guardian)('lessons.past', { sessionId: groupSession, playerId })) as unknown as { role: string; mayEdit: boolean }
      expect(past).toMatchObject({ role: 'learner', mayEdit: false })
      const history = (await as(guardian)('lessons.history', { playerId })) as unknown as { history: unknown[] }
      expect(history.history).toEqual([])
    }
    const client = (await as(alex)('clients.get', { playerId: quinnId })) as unknown as { playerName: string; status: string }
    expect(client).toMatchObject({ playerName: 'Quinn Young', status: 'active' })
    expect(openSessionId).toBeTruthy()
    expect(paidSessionId).toBeTruthy()
  })

  it('is idempotent: a second run returns the same ids and changes no row in any table', async () => {
    const first = { money: await seedMoneyStates(), child: await seedManagedChild() }
    const settled = await snapshot()
    expect(await seedMoneyStates()).toEqual(first.money)
    expect(await seedManagedChild()).toEqual(first.child)
    expect(await snapshot()).toEqual(settled)
  })

  it('matches the exported shape entries exactly', async () => {
    await seedMoneyStates()
    await seedManagedChild()
    const [alex] = await db.query<{ id: string }>(`SELECT pr.id AS id FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
    const titles = Object.keys(MONEY_CHILD_SHAPE.sessionsByTitle)
    const linked = async (table: string) => (await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE provider_id = $1 AND offering_id IN (SELECT id FROM offerings WHERE title = ANY($2))`, [alex.id, titles]))[0].n
    expect(await linked('sessions')).toBe(MONEY_CHILD_SHAPE.sessions)
    expect(await linked('bookings')).toBe(MONEY_CHILD_SHAPE.bookings)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM offerings WHERE provider_id = $1 AND title = ANY($2)`, [alex.id, titles]))[0].n).toBe(MONEY_CHILD_SHAPE.offerings)
    const byTitle = await db.query<{ title: string; n: number }>(
      `SELECT o.title, count(*)::int AS n FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.provider_id = $1 AND o.title = ANY($2) GROUP BY o.title`, [alex.id, titles])
    expect(Object.fromEntries(byTitle.map((r) => [r.title, r.n]))).toEqual(MONEY_CHILD_SHAPE.sessionsByTitle)
  })
})
