import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { CALENDAR_FIXTURE_COACH, CALENDAR_FIXTURE_NOW, seedRichStates } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

function fixtureEnv() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', CALENDAR_FIXTURE_NOW)
}

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)

describe('seeded student photos', () => {
  it('coach day items, learner history and guardian family rows carry photoUrl, and a second compose writes nothing', async () => {
    fixtureEnv()
    await seedRichStates()
    const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [CALENDAR_FIXTURE_COACH])
    const alex = (await loadActor(db, u.id)) as Actor & { providerId: string }
    const days = await as(alex)('calendar.days', { from: '2026-11-30', to: '2026-11-30' }) as unknown as {
      days: { items: { who: string; timeText: string; photoUrl: string | null }[] }[]
    }
    const mayaItem = days.days[0].items.find((i) => i.who.includes('Maya') && i.timeText.startsWith('5:00'))
    expect(mayaItem?.photoUrl).toMatch(/^\/api\/photos\/pho_[0-9a-f]{32}$/)
    const [m] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const mayaActor = (await loadActor(db, m.id))!
    const [p] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [m.id])
    const hist = await as(mayaActor)('lessons.history', { playerId: p.id }) as unknown as { history: { photoUrl: string | null }[] }
    expect(hist.history.length).toBeGreaterThan(0)
    for (const h of hist.history) expect(h.photoUrl).toMatch(/^\/api\/photos\/pho_[0-9a-f]{32}$/)
    const [d] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'dave@demo.vamoverse.app'`)
    const daveActor = (await loadActor(db, d.id))!
    const family = await as(daveActor)('family.list', {}) as unknown as { displayName: string; photoUrl: string | null }[]
    for (const name of ['Leo Kim', 'Mia Kim', 'Noah Kim']) {
      const kid = family.find((f) => f.displayName === name)
      expect(kid?.photoUrl, name).toMatch(/^\/api\/photos\/pho_[0-9a-f]{32}$/)
    }
    const counts = async () => ({
      photos: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM photos`))[0].n,
      clients: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM clients`))[0].n,
    })
    const before = await counts()
    await seedRichStates()
    expect(await counts()).toEqual(before)
    vi.unstubAllEnvs()
  }, 180_000)
})
