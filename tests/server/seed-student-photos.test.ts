import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { getPhoto } from '@/server/modules/photos/photos'
import { CALENDAR_FIXTURE_COACH, CALENDAR_FIXTURE_NOW, campWindowDays, seedRichStates } from '../../scripts/calendar-fixture'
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
    await seedRichStates({ avoidDays: campWindowDays() })
    const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [CALENDAR_FIXTURE_COACH])
    const alex = (await loadActor(db, u.id)) as Actor & { providerId: string }
    const days = await as(alex)('calendar.days', { from: '2026-11-30', to: '2026-11-30' }) as unknown as {
      days: { items: { who: string; timeText: string; photoUrl: string | null }[] }[]
    }
    const mayaItem = days.days[0].items.find((i) => i.who.includes('Maya') && i.timeText.startsWith('5:00'))
    expect(mayaItem?.photoUrl).toMatch(/^\/api\/photos\/pho_[0-9a-f]{32}$/)
    const served = await getPhoto(db, mayaItem!.photoUrl!.split('/').pop()!, alex)
    expect(served?.bytes.length).toBeGreaterThan(2000)
    expect(served?.contentType).toBe('image/jpeg')
    const meta = await sharp(served!.bytes).metadata()
    expect(meta.width).toBe(256)
    expect(meta.height).toBe(256)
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
    const juniors = (await as(alex)('clients.list', {})) as unknown as { playerName: string; junior: boolean; contactUserId: string }[]
    const kims = juniors.filter((c) => ['Leo Kim', 'Mia Kim', 'Noah Kim'].includes(c.playerName))
    expect(kims.length).toBe(3)
    for (const k of kims) expect(k.junior).toBe(true)
    expect(new Set(kims.map((k) => k.contactUserId)).size).toBe(1)
    const [nov] = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = 'November private lessons' AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 1`)
    const past = (await as(alex)('lessons.past', { sessionId: nov.id, playerId: p.id })) as unknown as {
      mayEdit: boolean; workedOn: { skills: string[] }; radar: { tier: number | null }[]; levels: unknown
    }
    expect(past.mayEdit).toBe(true)
    expect(past.workedOn.skills.length).toBeGreaterThan(0)
    expect(past.radar.some((a) => a.tier !== null)).toBe(true)
    expect(JSON.stringify(past.levels)).toContain('"tier":')
    const [g] = await db.query<{ id: string }>(`SELECT id FROM players WHERE display_name = 'Grace Ho' AND removed_at IS NULL`)
    const grace = (await as(alex)('progress.get', { playerId: g.id })) as unknown as { axes: { skill: string; tier: number | null }[] }
    for (const skill of ['forehand', 'backhand', 'serve']) {
      expect(grace.axes.find((a) => a.skill === skill)?.tier, skill).toBe(2)
    }
    const counts = async () => ({
      photos: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM photos`))[0].n,
      clients: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM clients`))[0].n,
    })
    const before = await counts()
    await seedRichStates({ avoidDays: campWindowDays() })
    expect(await counts()).toEqual(before)
    vi.unstubAllEnvs()
  }, 180_000)
})
