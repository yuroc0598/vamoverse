import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { seedCalendarFixture, seedClinicAnnouncements, seedCoachMovedLesson, seedJuniorCampInvite, seedSamPackAndPhoto, seedSummerCampThread, seedWinterJuniorCamp } from '../../scripts/calendar-fixture'
import { resetDb } from '../helpers/db'

function env() {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
}

async function snapshot() {
  const out: Record<string, string | null> = {}
  const tables = await db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`)
  for (const { t } of tables) out[t] = (await db.query<{ h: string | null }>(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM "${t}" x`))[0].h
  return out
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('camp coverage fixtures (build #10, frames 180/196/197/203-206)', () => {
  it('seeds Winter Junior Camp: 8 campers, Ava paid, Dave $450 due order Dec 14, Dec 22 Rain-cancelled', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { eventId, orderId } = await seedWinterJuniorCamp()
    const [row] = await db.query<{ title: string; status: string; listed: boolean; kind: string; audience: string; capacity: number }>(
      `SELECT title, status, listed, kind, audience, capacity FROM events WHERE id = $1`, [eventId])
    expect(row).toMatchObject({ title: 'Winter Junior Camp', status: 'published', listed: true, kind: 'camp', audience: 'juniors', capacity: 20 })
    const days = await db.query<{ date: string; status: string; reason: string | null }>(
      `SELECT date::text AS date, status, cancel_reason AS reason FROM event_days WHERE event_id = $1 ORDER BY date`, [eventId])
    expect(days).toEqual([
      { date: '2026-12-21', status: 'scheduled', reason: null },
      { date: '2026-12-22', status: 'cancelled', reason: 'Rain' },
      { date: '2026-12-23', status: 'scheduled', reason: null },
    ])
    const regs = await db.query<{ name: string; ps: string }>(
      `SELECT p.display_name AS name, r.payment_status AS ps FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.event_id = $1 AND r.status <> 'cancelled' ORDER BY name`, [eventId])
    expect(regs.map((r) => r.name)).toEqual(['Ava Patel', 'Ben Ito', 'Chloe Wu', 'Leo Kim', 'Max Cole', 'Mia Lopez', 'Noah Kim', 'Ryan Cole'])
    expect(regs.find((r) => r.name === 'Ava Patel')!.ps).toMatch(/paid/)
    for (const r of regs.filter((x) => x.name !== 'Ava Patel')) expect(r.ps).not.toMatch(/paid/)
    const [order] = await db.query<{ created: string; total: number }>(
      `SELECT o.created_at::text AS created, sum(op.price_cents)::int AS total FROM orders o JOIN event_registrations r ON r.order_id = o.id JOIN event_options op ON op.id = r.option_id WHERE o.id = $1 GROUP BY o.created_at`, [orderId])
    expect(order.created).toMatch(/^2026-12-14/)
    expect(order.total).toBe(45000)
    const settled = await snapshot()
    await seedWinterJuniorCamp()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)

  it('seeds a pending held signup for Leo on Junior Camp Dec 28-30', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { registrationId } = await seedJuniorCampInvite()
    const [reg] = await db.query<{ status: string; ps: string; title: string }>(
      `SELECT r.status, r.payment_status AS ps, e.title FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = $1`, [registrationId])
    expect(reg).toMatchObject({ status: 'held', title: 'Junior Camp' })
    expect(reg.ps).not.toMatch(/paid/)
  }, 300_000)

  it('gives Sam a 5-session $275 pack and a profile photo', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { packageId, photoUrl } = await seedSamPackAndPhoto()
    expect(photoUrl).toMatch(/^\/api\/photos\//)
    const [pack] = await db.query<{ name: string; credits: number; price: number; valid: number | null; minutes: number | null }>(
      `SELECT name, credits, price_cents AS price, valid_days AS valid, duration_minutes AS minutes FROM packages WHERE id = $1`, [packageId])
    expect(pack).toMatchObject({ name: '5 hitting sessions', credits: 5, price: 27500, valid: 90, minutes: 90 })
  }, 300_000)

  it('pins the two announcements on the live 3.5 Doubles Clinic group', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { threadId } = await seedClinicAnnouncements()
    const anns = await db.query<{ body: string }>(
      `SELECT body FROM chat_group_announcements WHERE conversation_id = $1 ORDER BY created_at`, [threadId])
    expect(anns.map((a) => a.body)).toEqual([
      'Bring a water bottle. Courts 3–4 this week.',
      'Bring a racquet and arrive 10 minutes early.',
    ])
  }, 300_000)

  it('seeds a past Summer Camp 2026 thread with Dave as a member', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { threadId } = await seedSummerCampThread()
    const [row] = await db.query<{ title: string; status: string; kind: string }>(
      `SELECT e.title, e.status, c.kind FROM conversations c JOIN events e ON e.id = c.event_id WHERE c.id = $1`, [threadId])
    expect(row).toMatchObject({ title: 'Summer Camp 2026', status: 'completed', kind: 'event' })
    const msgs = await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [threadId])
    expect(msgs.map((m) => m.body)).toContain('Thanks for a great week at Summer Camp!')
    const [mem] = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id WHERE r.event_id = (SELECT event_id FROM conversations WHERE id = $1) AND lower(u.email) = 'dave@demo.vamoverse.app'`, [threadId])
    expect(mem.n).toBe(1)
  }, 300_000)

  it('moves Noah\u2019s Dec 1 Junior Development to 4:30 PM as an unanswered coach move', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { sessionId } = await seedCoachMovedLesson()
    const [session] = await db.query<{ starts: string }>(`SELECT (starts_at AT TIME ZONE 'America/Los_Angeles')::text AS starts FROM sessions WHERE id = $1`, [sessionId])
    expect(session.starts).toContain('16:30')
    const settled = await snapshot()
    await seedCoachMovedLesson()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)
})
