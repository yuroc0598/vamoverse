import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { todoThread } from '@/server/modules/calendar/todo-thread'
import { seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const FIXTURE_NOW = '2026-12-01T00:25:00Z'

function env(options: { nodeEnv?: string } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', options.nodeEnv ?? 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', FIXTURE_NOW)
}

type Card = { id: string; kind: string }
const attendanceIds = (cards: Card[]) => cards.filter((c) => c.kind === 'attendance').map((c) => c.id).sort()

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('todo attendance honors the fixture business clock', () => {
  it('lists no attendance card for sessions ending after the fixture instant; wall, unset and production agree', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'alex@demo.vamoverse.app'`)
    const alex = (await loadActor(db, a.id))!
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = (SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers p ON p.id = o.provider_id WHERE p.user_id = $1 AND s.status = 'scheduled' ORDER BY s.starts_at DESC LIMIT 1)`, [a.id])

    vi.unstubAllEnvs()
    const wall = await as(alex)('todo.list', {}) as unknown as { badge: number; cards: Card[] }
    expect(wall.cards.some((c) => c.kind === 'attendance')).toBe(true)
    const unset = await as(alex)('todo.list', {}) as unknown as { badge: number; cards: Card[] }
    expect(attendanceIds(unset.cards)).toEqual(attendanceIds(wall.cards))

    env()
    const fixed = await as(alex)('todo.list', {}) as unknown as { badge: number; cards: Card[] }
    const attendance = fixed.cards.filter((c) => c.kind === 'attendance')
    const ends = attendance.length
      ? await db.query<{ ends: Date }>(
        `SELECT s.ends_at AS ends FROM sessions s WHERE s.id = ANY($1)`,
        [attendance.map((c) => c.id.replace('attendance:', ''))])
      : []
    expect(ends.length).toBe(attendance.length)
    expect(ends.every((r) => new Date(r.ends).getTime() <= Date.parse(FIXTURE_NOW))).toBe(true)
    expect(await todoThread(db, alex, new Date(FIXTURE_NOW))).toMatchObject({ count: fixed.badge })

    env({ nodeEnv: 'production' })
    const prod = await as(alex)('todo.list', {}) as unknown as { badge: number; cards: Card[] }
    expect(attendanceIds(prod.cards)).toEqual(attendanceIds(wall.cards))
  })
})
