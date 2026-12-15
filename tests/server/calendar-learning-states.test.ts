import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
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
afterEach(() => { vi.unstubAllEnvs() })

describe('learning states (recap, About me, packs, Dec 7 availability)', () => {
  it('annotates six pre-fixture Maya lessons plus Dave juniors, sets About me and packs, and opens Dec 7 windows', async () => {
    fixtureEnv()
    const composed = await seedRichStates({ avoidDays: campWindowDays() })
    expect(composed.learning.noted).toBeGreaterThanOrEqual(5)
    expect(composed.junior.noted).toBe(9)
    const [alexU] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [CALENDAR_FIXTURE_COACH])
    const [mayaU] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
    const alex = (await loadActor(db, alexU.id)) as Actor & { providerId: string }
    const maya = (await loadActor(db, mayaU.id))!
    const [mayaPlayer] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [mayaU.id])
    const hist = (await as(maya)('lessons.history', { playerId: mayaPlayer.id })) as unknown as {
      history: { kind: string; title: string; dateText: string; timeText: string; workedOnText: string | null; recapPreview: string | null }[]
    }
    const annotated = hist.history.filter((r) => r.recapPreview !== null)
    expect(annotated.length).toBe(6)
    expect(annotated.filter((r) => r.kind === 'private').length).toBe(6)
    for (const row of annotated) {
      expect(row.workedOnText).toBeTruthy()
      expect(row.recapPreview).not.toContain('\n')
    }
    const dec7 = hist.history.find((r) => r.title === 'Private lesson' && r.dateText === 'Mon, Dec 7' && r.timeText === '5:00 PM – 6:00 PM')
    expect(dec7?.recapPreview ?? null).toBeNull()

    expect(((await as(maya)('account.get', {})) as unknown as { aboutMe: string | null }).aboutMe).toBeTruthy()
    expect(((await as(alex)('account.get', {})) as unknown as { aboutMe: string | null }).aboutMe).toBeNull()
    const own = (await as(alex)('packages.list', {})) as unknown as { name: string; active: boolean }[]
    expect(own.length).toBe(4)
    expect(own.filter((p) => p.active).length).toBe(3)
    const slug = ((await as(alex)('provider.settings', {})) as unknown as { slug: string }).slug
    const pub = (await as(maya)('packages.public', { slug })) as unknown as { name: string }[]
    expect(pub.length).toBe(3)
    const [daveU] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = 'dave@demo.vamoverse.app'`)
    const dave = (await loadActor(db, daveU.id))!
    const [leo] = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1 AND display_name = 'Leo Kim'`, [daveU.id])
    const leoHist = (await as(dave)('lessons.history', { playerId: leo.id })) as unknown as {
      history: { recapPreview: string | null; workedOnText: string | null }[]
    }
    const roster = (await as(alex)('clients.list', {})) as unknown as {
      playerName: string; junior: boolean; contactUserId: string; contactName: string }[]
    const daves = roster.filter((r) => r.contactName === 'Dave Kim')
    expect(daves.filter((r) => r.junior).map((r) => r.playerName).sort()).toEqual(['Leo Kim', 'Mia Kim', 'Noah Kim'])
    expect(new Set(daves.map((r) => r.contactUserId)).size).toBe(1)
    expect(new Set(daves.map((r) => r.playerName)).size).toBe(daves.length)
    const upcoming = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.player_id = $1 AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz`, [leo.id, CALENDAR_FIXTURE_NOW])
    expect(upcoming[0].n).toBeGreaterThanOrEqual(1)
    const leoDone = leoHist.history.filter((r) => r.recapPreview !== null)
    expect(leoDone.length).toBeGreaterThanOrEqual(3)
    for (const row of leoDone) expect(row.workedOnText).toBeTruthy()
    const avail = (await as(alex)('availability.days', { from: '2026-12-07', to: '2026-12-07' })) as unknown as {
      days: { date: string; occurrences: { fragments: { startTime: string; endTime: string }[] }[] }[]
    }
    const fragments = avail.days.find((d) => d.date === '2026-12-07')!.occurrences
      .flatMap((o) => o.fragments.map((f) => `${f.startTime}-${f.endTime}`))
    expect(fragments).toContain('15:00-17:00')
    expect(fragments).toContain('18:00-19:00')
  })
})
