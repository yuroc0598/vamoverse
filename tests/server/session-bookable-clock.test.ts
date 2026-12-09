import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'
import { seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeUser } from '../helpers/factories'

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

const connectWith = async (coach: ProviderActor, who: Actor) => {
  const { requestId } = await as(who)('connections.request', { userId: coach.userId }) as unknown as { requestId: string }
  await as(coach)('connections.accept', { requestId })
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('session bookability honors the fixture business clock', () => {
  it('marks the Dec 7 group session bookable at the fixture instant and completes the booking', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const [s] = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id
       JOIN users u ON u.id = pr.user_id
       WHERE lower(u.email) = 'alex@demo.vamoverse.app' AND o.title = 'Adult Advanced Group (UTR 6–8)'
         AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::date = '2026-12-07' AND s.status = 'scheduled'`)
    const [maya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const mayaActor = (await loadActor(db, maya.id))!
    const view = await as(mayaActor)('sessions.view', { sessionId: s.id }) as unknown as { bookable: boolean }
    expect(view.bookable).toBe(true)
    const newcomer = await makeUser('Seat Booker', { onboard: true })
    const [au] = await db.query<{ id: string }>(`SELECT u.id AS id FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
    await connectWith((await loadActor(db, au.id)) as ProviderActor, newcomer)
    const booked = await as(newcomer)('bookings.create', { sessionId: s.id, method: 'venmo' }) as unknown as { booking: { status: string } }
    expect(['confirmed', 'held']).toContain(booked.booking.status)
  })

  it('without the fixture the same session reads past, and production is identical', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const [s] = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id
       JOIN users u ON u.id = pr.user_id
       WHERE lower(u.email) = 'alex@demo.vamoverse.app' AND o.title = 'Adult Advanced Group (UTR 6–8)'
         AND (s.starts_at AT TIME ZONE 'America/Los_Angeles')::date = '2026-12-07' AND s.status = 'scheduled'`)
    const [maya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const mayaActor = (await loadActor(db, maya.id))!
    vi.unstubAllEnvs()
    const wall = await as(mayaActor)('sessions.view', { sessionId: s.id }) as unknown as { bookable: boolean }
    expect(wall.bookable).toBe(false)
    env({ nodeEnv: 'production' })
    const prod = await as(mayaActor)('sessions.view', { sessionId: s.id }) as unknown as { bookable: boolean }
    expect(prod.bookable).toBe(false)
  })
})
