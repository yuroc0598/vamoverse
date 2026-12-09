import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { seedTodoMix } from '../../scripts/calendar-fixture'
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

type Card = { id: string; kind: string }

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('todo mix (BE2 slice of the rich seed, for frames 12/14/116/140)', () => {
  it('refuses before any query without the disposable fixture opt-in', async () => {
    const calls = vi.spyOn(db, 'query')
    try {
      await expect(seedTodoMix()).rejects.toThrow()
      expect(calls).not.toHaveBeenCalled()
    } finally { calls.mockRestore() }
  })

  it('holds the locked mix at the fixture instant: past group attendance, open join request, paid claim, completed item', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { pastSessionId, requestBookingId } = await seedTodoMix()
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'alex@demo.vamoverse.app'`)
    const alex = (await loadActor(db, a.id))!
    const list = await as(alex)('todo.list', {}) as unknown as { badge: number; cards: Card[] }
    const kinds = new Set(list.cards.map((c) => c.kind))
    expect(kinds.has('attendance')).toBe(true)
    expect(kinds.has('join_request')).toBe(true)
    expect(kinds.has('claim')).toBe(true)
    expect(list.cards.find((c) => c.kind === 'attendance')?.id).toBe(`attendance:${pastSessionId}`)
    expect(list.cards.find((c) => c.kind === 'join_request')?.id).toBe(`request:${requestBookingId}`)
    const done = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM todo_done WHERE user_id = $1`, [a.id])
    expect(done[0].n).toBeGreaterThanOrEqual(1)
  })

  it('is idempotent: a second run returns the same ids and changes no row in any table', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const first = await seedTodoMix()
    const settled = await snapshot()
    expect(await seedTodoMix()).toEqual(first)
    expect(await snapshot()).toEqual(settled)
  })
})
