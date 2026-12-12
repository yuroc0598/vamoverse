import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seedEventDetailsStates } from '../../scripts/seed-event-details'
import { resetDb } from '../helpers/db'

function env() {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
}

async function snapshot() {
  const out: Record<string, string | null> = {}
  const tables = await db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`)
  for (const { t } of tables) out[t] = (await db.query<{ h: string | null }>(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM "${t}" x`))[0].h
  return out
}

const roster = async (sessionId: string) =>
  db.query<{ name: string; status: string; ps: string }>(
    `SELECT p.display_name AS name, b.status, b.payment_status AS ps FROM bookings b
     JOIN players p ON p.id = b.player_id WHERE b.session_id = $1 AND b.status <> 'cancelled' ORDER BY name`,
    [sessionId])

beforeEach(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
}, 180_000)
afterEach(() => { vi.unstubAllEnvs() })

describe('event-details seed states (6.6 E-frames)', () => {
  it('seeds clinic/JD rosters, a full Match Play with waitlist, and full groups', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    const { clinic, jd, match, waitlisted } = await seedEventDetailsStates()

    const clinicRows = await roster(clinic)
    expect(clinicRows.map((r) => r.name)).toEqual(['Grace Ho', 'Ken Ito', 'Maya Chen', 'Omar Haddad', 'Sarah Patel', 'Tina Ruiz'])
    for (const r of clinicRows.filter((x) => x.name !== 'Omar Haddad')) expect(r.ps).toMatch(/paid/)
    expect(clinicRows.find((r) => r.name === 'Omar Haddad')!.ps).not.toMatch(/paid/)

    const jdRows = await roster(jd)
    expect(jdRows.map((r) => r.name)).toEqual(['Ava Patel', 'Ethan Ito', 'Lily Shah', 'Noah Kim', 'Ryan Cole', 'Zoe Park'])
    expect(jdRows.find((r) => r.name === 'Ava Patel')!.ps).not.toMatch(/paid/)
    for (const r of jdRows.filter((x) => x.name !== 'Ava Patel')) expect(r.ps).toMatch(/paid/)

    const matchRows = await roster(match)
    expect(matchRows.filter((r) => r.status === 'confirmed')).toHaveLength(8)
    const waiting = matchRows.filter((r) => r.status === 'waitlisted').map((r) => r.name).sort()
    expect(waiting).toEqual(['Kate Moss', 'Maya Chen'])
    expect(waitlisted).toHaveLength(2)
  }, 300_000)

  it('reruns write nothing', async () => {
    env()
    expect(await seedCalendarFixture()).toBe(true)
    await seedEventDetailsStates()
    const settled = await snapshot()
    await seedEventDetailsStates()
    expect(await snapshot()).toEqual(settled)
  }, 300_000)
})
