import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'
import { seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeUser } from '../helpers/factories'

const connectWith = async (coach: ProviderActor, who: Actor) => {
  const { requestId } = await as(who)('connections.request', { userId: coach.userId }) as unknown as { requestId: string }
  await as(coach)('connections.accept', { requestId })
}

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

type Slot = { sessionId: string; title: string; spotsLeft: number }
type Day = { date: string; slots: Slot[] }
type Group = { offeringId: string; title: string; nextSessionId: string | null }
type Page = { openTimes: Day[]; groups: Group[] }

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('find page bookability honors the fixture business clock', () => {
  it('shows the Dec 1-13 open sessions and live group next-sessions at the fixture instant, and books a Dec 7 seat', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const [p] = await db.query<{ slug: string }>(
      `SELECT pr.slug FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
    const [maya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const mayaActor = (await loadActor(db, maya.id))!
    const page = await as(mayaActor)('find.page', { slug: p.slug }) as unknown as Page
    const dec7 = page.openTimes.find((d) => d.date === '2026-12-07')
    expect(dec7).toBeDefined()
    expect(dec7!.slots.some((s) => s.spotsLeft > 0)).toBe(true)
    const dec9 = page.openTimes.find((d) => d.date === '2026-12-09')
    expect(dec9!.slots.filter((s) => s.title === '3.5 Doubles Clinic').map((s) => s.spotsLeft)).toEqual([2])
    expect(page.groups.length).toBeGreaterThan(0)
    expect(page.groups.every((g) => g.nextSessionId !== null)).toBe(true)
    const adv = page.groups.find((g) => g.title === 'Adult Advanced Group (UTR 6–8)')!
    const [advNext] = await db.query<{ date: string }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date FROM sessions s WHERE s.id = $1`, [adv.nextSessionId])
    expect(advNext.date).toBe('2026-11-30')

    const newcomer = await makeUser('Rookie Player', { onboard: true })
    const [au] = await db.query<{ id: string }>(`SELECT u.id AS id FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
    await connectWith((await loadActor(db, au.id)) as ProviderActor, newcomer)
    const seat = dec7!.slots.find((s) => s.spotsLeft > 0)!
    const booked = await as(newcomer)('bookings.create', { sessionId: seat.sessionId, method: 'venmo' }) as unknown as { booking: { status: string } }
    expect(['confirmed', 'held']).toContain(booked.booking.status)
  })

  it('without the fixture the same page answers by the wall clock, and production is identical', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const [p] = await db.query<{ slug: string }>(
      `SELECT pr.slug FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
    const [maya] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const mayaActor = (await loadActor(db, maya.id))!
    vi.unstubAllEnvs()
    const wall = await as(mayaActor)('find.page', { slug: p.slug }) as unknown as Page
    expect(wall.openTimes.every((d) => d.date >= '2026-12-08')).toBe(true)
    env({ nodeEnv: 'production' })
    const prod = await as(mayaActor)('find.page', { slug: p.slug }) as unknown as Page
    expect(prod.openTimes.map((d) => d.date)).toEqual(wall.openTimes.map((d) => d.date))
  })
})
