import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { CALENDAR_FIXTURE_NOW, campWindowDays, seedRichStates } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function fixtureEnv() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_TEAM_ID']) delete process.env[key]
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', CALENDAR_FIXTURE_NOW)
}

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

const dayLA = (d: Date | string) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(d))
  const get = (t: string) => parts.find((p) => p.type === t)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)

afterEach(() => { vi.unstubAllEnvs() })

describe('the lapse chip fixture', () => {
  it('pins Olivia Martinez to one Oct-14 attended lesson; the never-booked juniors stay absent', async () => {
    fixtureEnv()
    await seedRichStates({ avoidDays: campWindowDays() })
    const alex = await byPhone('+14155550101')
    const booked = await as(alex)('clients.list', { booked: true, includeArchived: true })
    const olivia = booked.find((c) => c.playerName === 'Olivia Martinez')!
    expect(dayLA(olivia.lastSessionAt!)).toBe('2026-10-14')
    const juniors = await db.query<{ id: string }>(`SELECT p.id FROM players p LEFT JOIN users g ON g.id = p.guardian_user_id
      WHERE (p.display_name, COALESCE(g.email, '')) IN (('Ava Patel', 'sarah@demo.vamoverse.app'), ('Kai Ito', 'ken@demo.vamoverse.app'),
        ('Ravi Patel', 'sarah@demo.vamoverse.app'), ('Ren Ito', 'ken@demo.vamoverse.app'))
        OR (p.display_name = 'Sarah Patel' AND p.user_id = (SELECT id FROM users WHERE email = 'sarah@demo.vamoverse.app'))`)
    expect(juniors).toHaveLength(5)
    const bookedIds = new Set(booked.map((c) => c.playerId))
    for (const j of juniors) expect(bookedIds.has(j.id)).toBe(false)
  })
})
