import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from 'pg'
import { db, type Db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { seedRichStates, campWindowDays, CALENDAR_FIXTURE_NOW } from '../../scripts/calendar-fixture'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { loadActor } from '@/server/modules/users/accounts'

const NOW = CALENDAR_FIXTURE_NOW
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

async function lane() {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] })
  const query = db.query
  vi.spyOn(db, 'query').mockImplementation(((sql: string, params?: unknown[]) => {
    return query(sql.replace(/\bnow\(\)/gi, `TIMESTAMPTZ '${NOW}'`), params)
  }) as Db['query'])
  const clientQuery = Client.prototype.query
  vi.spyOn(Client.prototype, 'query').mockImplementation((function (this: unknown, ...args: unknown[]) {
    if (typeof args[0] === 'string') args[0] = args[0].replace(/\bnow\(\)/gi, `TIMESTAMPTZ '${NOW}'`)
    return (clientQuery as (...a: unknown[]) => unknown).apply(this, args)
  }) as unknown as typeof Client.prototype.query)
  const address = new URL(process.env.DATABASE_URL!)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', `${address.hostname}:${address.port}`)
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', NOW)
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  await resetDb()
  expect(await seed()).toBe(true)
  vi.mocked(db.query).mockClear()
  await seedRichStates({ avoidDays: campWindowDays() })
}

describe('lane seed carries the 161/162/173 picker levels', () => {
  it('serves numeric levels, areas and roles for every mocked person', async () => {
    await lane()
    const levels = await db.query<{ email: string; city: string | null; ntrp: number | null; utr: number | null }>(
      `SELECT u.email, u.city, p.ntrp::float AS ntrp, p.utr_singles::float AS utr FROM users u
       LEFT JOIN players p ON p.user_id = u.id AND p.guardian_user_id IS NULL AND p.removed_at IS NULL
       WHERE u.email IN ('maya@demo.vamoverse.app','ken@demo.vamoverse.app','sarah@demo.vamoverse.app','dave@demo.vamoverse.app','maria.calendar@demo.vamoverse.app','omar.calendar@demo.vamoverse.app')`)
    const byEmail = Object.fromEntries(levels.map((r) => [r.email, r]))
    expect(byEmail['maya@demo.vamoverse.app']).toMatchObject({ city: 'Fremont', ntrp: 3.5, utr: null })
    expect(byEmail['ken@demo.vamoverse.app']).toMatchObject({ city: 'San Jose', ntrp: null, utr: 5.2 })
    expect(byEmail['sarah@demo.vamoverse.app']).toMatchObject({ city: 'Fremont', ntrp: 3.5, utr: null })
    expect(byEmail['dave@demo.vamoverse.app']).toMatchObject({ city: 'Fremont', ntrp: null, utr: null })
    expect(byEmail['maria.calendar@demo.vamoverse.app']).toMatchObject({ city: 'Mission Hills', ntrp: null, utr: 10.1 })
    expect(byEmail['omar.calendar@demo.vamoverse.app']).toMatchObject({ city: 'Fremont', ntrp: 3, utr: null })

    const [alexId] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'alex@demo.vamoverse.app'`)
    const alex = await as((await loadActor(db, alexId.id))!)('clients.list', {}) as unknown as {
      playerName: string; contactName: string; area: string | null; ntrp: number | null; utr: number | null; roleLabel: string; familyKids: string[] }[]
    const byName = Object.fromEntries(alex.map((c) => [c.playerName, c]))
    expect(byName['Maya Chen']).toMatchObject({ area: 'Fremont', ntrp: 3.5, utr: null, roleLabel: 'Player', familyKids: [] })
    const ethanRows = alex.filter((c) => c.familyKids.includes('Ethan Ito'))
    expect(ethanRows.length).toBeGreaterThan(0)
    for (const k of ethanRows) {
      expect(k).toMatchObject({ area: 'San Jose' })
      expect(k.familyKids).toEqual(expect.arrayContaining(['Ethan Ito', 'Ben Ito']))
    }
    expect(ethanRows.find((c) => c.playerName === 'Ken Ito')).toMatchObject({ roleLabel: 'Player' })
    const avaRows = alex.filter((c) => c.familyKids.includes('Ava Patel'))
    expect(avaRows.length).toBeGreaterThan(0)
    for (const s of avaRows) {
      expect(s).toMatchObject({ area: 'Fremont' })
      expect(s.familyKids).toEqual(expect.arrayContaining(['Ava Patel']))
    }
    expect(byName['Sarah Patel']).toMatchObject({ ntrp: 3.5, utr: null })
    const noahRows = alex.filter((c) => c.familyKids.includes('Noah Kim'))
    expect(noahRows.length).toBeGreaterThan(0)
    for (const d of noahRows) {
      expect(d).toMatchObject({ area: 'Fremont' })
      expect(d.familyKids).toEqual(expect.arrayContaining(['Noah Kim', 'Leo Kim']))
    }

    const group = await as((await loadActor(db, alexId.id))!)('messages.newGroupPeople', {}) as unknown as { people: {
      userId: string; name: string; area: string | null; ntrp: number | null; utr: number | null; roleLabel: string | null; isStudent: boolean }[] }
    const person = Object.fromEntries(group.people.map((p) => [p.name, p]))
    expect(person['Maya Chen']).toMatchObject({ area: 'Fremont', ntrp: 3.5, utr: null, roleLabel: 'Player', isStudent: true })
    expect(person['Ken Ito']).toMatchObject({ area: 'San Jose', roleLabel: null, isStudent: true })
    const [sarahCal] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'sarah.calendar@demo.vamoverse.app'`)
    const [sarahSeed] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'sarah@demo.vamoverse.app'`)
    const byId = Object.fromEntries(group.people.map((p) => [p.userId, p]))
    expect(byId[sarahCal.id]).toMatchObject({ area: 'Fremont', roleLabel: null, isStudent: true })
    expect(byId[sarahSeed.id]).toMatchObject({ area: 'Fremont', roleLabel: null, isStudent: true })
    expect(person['Dave Kim']).toMatchObject({ area: 'Fremont', ntrp: null, utr: null, roleLabel: null, isStudent: true })
    expect(person['Sam Okafor']).toMatchObject({ area: 'Fremont', ntrp: null, utr: 10.5, roleLabel: null, isStudent: false })
  }, 300_000)
})
