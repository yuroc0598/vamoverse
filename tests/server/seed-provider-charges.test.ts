import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from 'pg'
import { db, type Db } from '@/server/db'
import { seed } from '../../scripts/seed-data'
import { seedRichStates, campWindowDays, CALENDAR_FIXTURE_NOW } from '../../scripts/calendar-fixture'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const NOW = CALENDAR_FIXTURE_NOW
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('lane seed takes charges and offers a pack', () => {
  it('Alex and Sam take charges and Alex has an active pack with Buy visible', async () => {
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
    const flags = await db.query<{ email: string; charges: boolean }>(
      `SELECT u.email, pr.charges_enabled AS charges FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email IN ('alex@demo.vamoverse.app', 'sam@demo.vamoverse.app')`)
    expect(new Map(flags.map((f) => [f.email, f.charges]))).toEqual(new Map([
      ['alex@demo.vamoverse.app', true], ['sam@demo.vamoverse.app', true],
    ]))
    const [alex] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = (SELECT id FROM users WHERE email = 'alex@demo.vamoverse.app')`)
    const pub = await as(null)('schedule.public', { slug: alex.slug }) as unknown as { provider: { acceptsPayments: boolean } }
    expect(pub.provider.acceptsPayments).toBe(true)
    const packs = await as(null)('packages.public', { slug: alex.slug }) as unknown as { id: string; active: boolean }[]
    expect(packs.length).toBeGreaterThan(0)
    expect(packs.every((p) => p.active)).toBe(true)
  }, 300_000)
})
