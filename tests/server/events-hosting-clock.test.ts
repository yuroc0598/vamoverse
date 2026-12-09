import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { hostingEvents } from '@/server/modules/events/lists'
import { seedCampEvent, seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function env(options: { nodeEnv?: string } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', options.nodeEnv ?? 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('hosted events honor the fixture business clock', () => {
  it('lists the Winter camp upcoming at the fixture instant and moves it to past after it ends', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { eventId } = await seedCampEvent()
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'alex@demo.vamoverse.app'`)
    const alex = (await loadActor(db, a.id))!
    const upcoming = await as(alex)('events.hosting', { scope: 'upcoming' }) as unknown as { events: { id: string }[] }
    expect(upcoming.events.map((e) => e.id)).toContain(eventId)
    const past = await as(alex)('events.hosting', { scope: 'past' }) as unknown as { events: { id: string }[] }
    expect(past.events.map((e) => e.id)).not.toContain(eventId)
    const movedUpcoming = await hostingEvents(db, alex, 'upcoming', null, new Date('2026-12-25T00:00:00Z'))
    expect(movedUpcoming.events.map((e) => e.id)).not.toContain(eventId)
    const movedPast = await hostingEvents(db, alex, 'past', null, new Date('2026-12-25T00:00:00Z'))
    expect(movedPast.events.map((e) => e.id)).toContain(eventId)
  })

  it('without the fixture the same calls answer by the wall clock, and production is identical', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { eventId } = await seedCampEvent()
    const [a] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'alex@demo.vamoverse.app'`)
    const alex = (await loadActor(db, a.id))!
    vi.unstubAllEnvs()
    const wall = await as(alex)('events.hosting', { scope: 'upcoming' }) as unknown as { events: { id: string }[] }
    expect(wall.events.map((e) => e.id)).toContain(eventId)
    env({ nodeEnv: 'production' })
    const prod = await as(alex)('events.hosting', { scope: 'upcoming' }) as unknown as { events: { id: string }[] }
    expect(prod.events.map((e) => e.id).sort()).toEqual(wall.events.map((e) => e.id).sort())
  })
})
