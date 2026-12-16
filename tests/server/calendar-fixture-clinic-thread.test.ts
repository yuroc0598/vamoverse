import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { assertCalendarFixtureEnv, CALENDAR_FIXTURE_NOW, CALENDAR_FIXTURE_SHAPE, currentShape, seedCalendarFixture, seedClinicThreadBackAndForth } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function fixtureEnv(options: { clock?: string | null; optIn?: boolean; db?: string } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) delete process.env[key]
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', options.db ?? new URL(process.env.DATABASE_URL!).host)
  if (options.optIn !== false) vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  if (options.clock !== null) vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', options.clock ?? CALENDAR_FIXTURE_NOW)
}

const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const userIdOf = async (email: string) => (await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email]))[0].id

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('clinic thread back-and-forth', () => {
  it('posts Maya, then the coach reply, then a second family in the Doubles Clinic thread, after the cancellation notice, without changing the shape', async () => {
    fixtureEnv()
    expect(await seedCalendarFixture()).toBe(true)
    const [alexId] = await db.query<{ id: string }>(`SELECT pr.id FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
    const before = await currentShape(alexId.id)
    const first = await seedClinicThreadBackAndForth()
    expect(first.posted).toBe(3)
    const [thread] = await db.query<{ id: string }>(
      `SELECT c.id FROM conversations c JOIN sessions s ON s.id = c.session_id JOIN offerings o ON o.id = c.offering_id WHERE o.title = '3.5 Doubles Clinic' AND s.status = 'cancelled' ORDER BY c.created_at LIMIT 1`)
    expect(first.threadId).not.toBe(thread.id)
    const [cancelled] = await db.query<{ body: string }>(`SELECT m.body FROM messages m WHERE m.conversation_id = $1 AND m.kind = 'update' AND m.update_kind = 'lesson_cancelled'`, [thread.id])
    expect(cancelled.body).toEqual(expect.stringContaining('cancelled'))
    const coach = await loadActor(db, await userIdOf('alex@demo.vamoverse.app'))
    const read = await as(coach)('messages.read', { threadId: first.threadId }) as { messages: { body: string; kind: string }[] }
    expect(read.messages.map((m) => [m.kind, m.body])).toEqual([
      ['text', expect.stringContaining('serves')],
      ['text', expect.stringContaining('Wednesday')],
      ['text', expect.stringContaining('serves')],
    ])
    const rows = await db.query<{ body: string; sender: string }>(
      `SELECT m.body, u.email AS sender FROM messages m JOIN users u ON u.id = m.sender_user_id WHERE m.conversation_id = $1 AND m.kind = 'text' ORDER BY m.created_at`, [first.threadId])
    expect(rows.map((r) => r.sender)).toEqual(['maya@demo.vamoverse.app', 'alex@demo.vamoverse.app', 'sarah.calendar@demo.vamoverse.app'])
    expect(await currentShape(alexId.id)).toEqual(before)
    expect(before).toEqual(CALENDAR_FIXTURE_SHAPE)
    const second = await seedClinicThreadBackAndForth()
    expect(second.posted).toBe(0)
    expect(second.threadId).toBe(first.threadId)
    expect(await count(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'text'`, [first.threadId])).toBe(3)
  })

  it('refuses without the guard and writes no message', async () => {
    fixtureEnv()
    expect(await seedCalendarFixture()).toBe(true)
    const messagesBefore = await count(`SELECT count(*)::int AS n FROM messages`)
    vi.unstubAllEnvs()
    fixtureEnv({ optIn: false })
    expect(() => assertCalendarFixtureEnv()).toThrow()
    await expect(seedClinicThreadBackAndForth()).rejects.toThrow(/refused, nothing written/)
    expect(await count(`SELECT count(*)::int AS n FROM messages`)).toBe(messagesBefore)
  })
})
