import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seedCampEvent } from '../../scripts/calendar-fixture'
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
  const out: Record<string, string | null> = {}
  const tables = await db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)
  for (const { t } of tables) out[t] = (await db.query<{ h: string | null }>(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM "${t}" x`))[0].h
  return out
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('camp event (BE2 slice of the rich seed, for frame 121)', () => {
  it('refuses before any query without the disposable fixture opt-in', async () => {
    const calls = vi.spyOn(db, 'query')
    try {
      await expect(seedCampEvent()).rejects.toThrow()
      expect(calls).not.toHaveBeenCalled()
    } finally { calls.mockRestore() }
  })

  it('adds one published, listed camp for all with five days and its whole-camp price', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { eventId } = await seedCampEvent()
    const [row] = await db.query<{ title: string; status: string; listed: boolean; kind: string; audience: string; capacity: number; court: string | null }>(
      `SELECT e.title, e.status, e.listed, e.kind, e.audience, e.capacity, c.name AS court FROM events e LEFT JOIN courts c ON c.id = e.court_id WHERE e.id = $1`, [eventId])
    expect(row).toMatchObject({ title: 'Winter Break Camp', status: 'published', listed: true, kind: 'camp', audience: 'all', capacity: 12, court: 'Fremont Tennis Center' })
    const days = await db.query<{ date: string; status: string }>(
      `SELECT d.date::text AS date, d.status FROM event_days d WHERE d.event_id = $1 ORDER BY d.date`, [eventId])
    // Rolling window (seed-run tomorrow + 6 days): exactly the 5 weekdays, all scheduled.
    const want: string[] = []
    for (let i = 1; want.length < 5; i++) {
      const d = new Date()
      d.setUTCDate(d.getUTCDate() + i)
      if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) want.push(d.toISOString().slice(0, 10))
    }
    expect(days.map((d) => [d.date, d.status])).toEqual(want.map((w) => [w, 'scheduled']))
    const options = await db.query<{ label: string; price: number }>(
      `SELECT label, price_cents AS price FROM event_options WHERE event_id = $1`, [eventId])
    expect(options).toEqual([{ label: 'Whole camp', price: 15000 }])
    const [pay] = await db.query<{ methods: string[] }>(`SELECT pay_methods AS methods FROM events WHERE id = $1`, [eventId])
    expect([...pay.methods].sort()).toEqual(['card', 'cash'])
    const [host] = await db.query<{ status: string }>(
      `SELECT h.status FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id JOIN users u ON u.id = pr.user_id WHERE h.event_id = $1 AND lower(u.email) = 'alex@demo.vamoverse.app'`, [eventId])
    expect(host?.status).toBe('accepted')
  })

  it('reads back through the real Find routes for Maya', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { eventId } = await seedCampEvent()
    const [maya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const mayaActor = await import('@/server/modules/users/accounts').then((m) => m.loadActor(db, maya.id))
    const found = await as(mayaActor!)('find.events', { kind: 'camp' }) as unknown as { id: string; title: string }[]
    expect(found.map((e) => e.id)).toContain(eventId)
    expect(found.find((e) => e.id === eventId)?.title).toBe('Winter Break Camp')
    const view = await as(mayaActor!)('events.view', { eventId }) as unknown as { event: { title: string; status: string } }
    expect(view.event.title).toBe('Winter Break Camp')
  })

  it('is idempotent: a second run returns the same id and changes no row in any table', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const first = await seedCampEvent()
    const settled = await snapshot()
    expect(await seedCampEvent()).toEqual(first)
    expect(await snapshot()).toEqual(settled)
  })
})
