import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider } from '../helpers/factories'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

function env() {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
}

describe('courts active flag (#32)', () => {
  it('courts.save toggles active by id; courts.list shows flags and filters', async () => {
    const coach = await makeProvider('Court Coach')
    const a = await as(coach)('courts.save', { name: 'Alpha' }) as unknown as { id: string; active: boolean }
    expect(a.active).toBe(true)
    const b = await as(coach)('courts.save', { name: 'Beta' }) as unknown as { id: string; active: boolean }
    const off = await as(coach)('courts.save', { id: b.id, name: 'Beta', active: false }) as unknown as { active: boolean }
    expect(off.active).toBe(false)
    const all = await as(coach)('courts.list', {}) as unknown as { id: string; active: boolean }[]
    expect(all.map((c) => [c.id, c.active]).sort()).toEqual([[a.id, true], [b.id, false]].sort())
    const only = await as(coach)('courts.list', { activeOnly: true }) as unknown as { id: string }[]
    expect(only.map((c) => c.id)).toEqual([a.id])
    const on = await as(coach)('courts.save', { id: b.id, name: 'Beta', active: true }) as unknown as { active: boolean }
    expect(on.active).toBe(true)
    await expect(as(coach)('courts.save', { id: 'crt_missing', name: 'Ghost', active: false })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('event-create picker excludes inactive courts', async () => {
    const coach = await makeProvider('Picker Coach')
    await as(coach)('courts.save', { name: 'Kept' })
    const off = await as(coach)('courts.save', { name: 'Dropped' }) as unknown as { id: string }
    await as(coach)('courts.save', { id: off.id, name: 'Dropped', active: false })
    const form = await as(coach)('events.newDefaults', {}) as unknown as { courts: { id: string; name: string }[] }
    expect(form.courts.map((c) => c.name)).toEqual(['Kept'])
  })

  it('seed leaves Fremont and Central Park active and Mission Hills inactive', async () => {
    env()
    await seed()
    expect(await seedCalendarFixture()).toBe(true)
    const rows = await db.query<{ name: string; active: boolean }>(
      `SELECT name, active FROM courts WHERE name IN ('Fremont Tennis Center', 'Central Park Courts', 'Mission Hills Park') ORDER BY name`)
    expect(rows).toEqual([
      { name: 'Central Park Courts', active: true },
      { name: 'Fremont Tennis Center', active: true },
      { name: 'Mission Hills Park', active: false },
    ])
    expect(await seedCalendarFixture()).toBe(false)
    const again = await db.query<{ name: string; active: boolean }>(
      `SELECT name, active FROM courts WHERE name IN ('Fremont Tennis Center', 'Central Park Courts', 'Mission Hills Park') ORDER BY name`)
    expect(again).toEqual(rows)
  })
})
