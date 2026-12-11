import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { zonedToUtc } from '@/lib/time'
import { db, type Db } from '@/server/db'
import type { ProviderActor } from '@/server/commands/define'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const REAL_NOW = '2026-12-08T20:00:00.000Z'
const FIXTURE_NOW = '2026-12-01T00:25:00Z'
const LA = 'America/Los_Angeles'
const at = (date: string, time: string) => zonedToUtc(date, time, LA)
const queries: { sql: string; params: unknown[] | undefined }[] = []

beforeEach(async () => {
  queries.length = 0
  await resetDb()
  await db.query(`SET TIME ZONE 'UTC'`)
  vi.useFakeTimers({ now: new Date(REAL_NOW), toFake: ['Date'] })
  const query = db.query
  vi.spyOn(db, 'query').mockImplementation(((sql, params) => {
    queries.push({ sql, params })
    return query(sql.replace(/\bnow\(\)/gi, `TIMESTAMPTZ '${REAL_NOW}'`), params)
  }) as Db['query'])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function fixtureClock(options: { guard?: boolean; value?: string; nodeEnv?: string } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', options.nodeEnv ?? 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  if (options.guard !== false) vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', options.value ?? FIXTURE_NOW)
}

async function coach(): Promise<ProviderActor> {
  const c = await makeProvider('Window Coach')
  await db.query(`UPDATE providers SET timezone = $2, private_minutes = 60, gap_minutes = 0 WHERE id = $1`, [c.providerId, LA])
  await as(c)('courts.save', { name: 'Fremont Tennis Center' })
  await as(c)('hours.set', { hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startTime: '15:00', endTime: '20:00' })) })
  return c
}

async function lessonAt(c: ProviderActor, title: string, startsAt: Date, minutes: number) {
  const { sessionIds: [id] } = await makeSeries(c, { title, kind: 'private', capacity: 1, startDate: '2026-12-10', repeatWeekdays: null, methods: ['cash'], priceCents: 9000, durationMinutes: minutes })
  await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + make_interval(mins => $3) WHERE id = $1`, [id, startsAt, minutes])
  return id
}

async function world() {
  const c = await coach()
  await lessonAt(c, 'Dec 7 private', at('2026-12-07', '17:00'), 60)
  await lessonAt(c, 'Dec 7 group slot', at('2026-12-07', '19:00'), 90)
  return c
}

type Read = { asOf: string; days: { date: string; past: boolean; writable: boolean; blockable: boolean; state: string; occurrences: { key: string; fragments: { startTime: string; endTime: string }[] }[]; occupied: { startsAt: string }[] }[] }
const read = (c: ProviderActor, from: string, to: string) => as(c)('availability.days', { from, to } as never) as unknown as Promise<Read>
const windows = (r: Read, date: string) => r.days.find((d) => d.date === date)!.occurrences.flatMap((o) => o.fragments.map((f) => `${f.startTime}-${f.endTime}`))

describe('availability.days with the fixture business clock', () => {
  it('offers the Dec 7 Available windows from the Nov 30 business instant, and the same world with the fixture off answers by the wall clock: Dec 7 is past with none', async () => {
    const c = await world()
    const wall = await read(c, '2026-12-07', '2026-12-07')
    expect(wall.days[0]).toMatchObject({ date: '2026-12-07', past: true, writable: false, state: 'known', occurrences: [] })
    expect(wall.days[0].occupied).toHaveLength(2)
    fixtureClock()
    const fixture = await read(c, '2026-12-07', '2026-12-07')
    expect(fixture.days[0]).toMatchObject({ date: '2026-12-07', past: false, state: 'known' })
    expect(windows(fixture, '2026-12-07')).toEqual(['15:00-17:00', '18:00-19:00'])
    expect(fixture.days[0].occupied).toHaveLength(2)
    const week = await read(c, '2026-12-07', '2026-12-11')
    expect(week.days.map((d) => d.past)).toEqual([false, false, false, false, false])
    expect(windows(week, '2026-12-08')).toEqual(['15:00-20:00'])
  })

  it('answers exactly by the wall clock when the fixture is unset and when NODE_ENV is production even with every variable set, and no database parameter carries the business instant', async () => {
    const c = await world()
    const wall = await read(c, '2026-12-01', '2026-12-13')
    fixtureClock({ nodeEnv: 'production' })
    queries.length = 0
    const production = await read(c, '2026-12-01', '2026-12-13')
    expect(production).toEqual(wall)
    expect(production.days.find((d) => d.date === '2026-12-07')!.past).toBe(true)
    expect(windows(production, '2026-12-07')).toEqual([])
    const carriesInstant = (p: unknown): boolean => (p instanceof Date ? p.toISOString() === '2026-12-01T00:25:00.000Z' : typeof p === 'string' ? p.startsWith('2026-12-01T00:25:00') : Array.isArray(p) ? p.some(carriesInstant) : false)
    expect(queries.filter((q) => (q.params ?? []).some(carriesInstant))).toEqual([])
  })

  it('refuses a business clock without the self-play guard or with a malformed value instead of ignoring it', async () => {
    const c = await world()
    fixtureClock({ guard: false })
    await expect(read(c, '2026-12-07', '2026-12-07')).rejects.toThrow(/self-play/)
    fixtureClock({ value: '2026-12-01' })
    await expect(read(c, '2026-12-07', '2026-12-07')).rejects.toThrow(/exact UTC ISO instant/)
  })

  it('writes follow the business clock (6.6): a day the fixture read shows as open and writable is written by add, block and gap', async () => {
    const c = await world()
    fixtureClock()
    const shown = await read(c, '2026-12-07', '2026-12-07')
    expect(shown.days[0]).toMatchObject({ past: false, writable: true, blockable: true })
    const revision = (shown as unknown as { revision: number }).revision
    const oneOff = { date: '2026-12-07', startsAt: at('2026-12-07', '13:00').toISOString(), endsAt: at('2026-12-07', '14:00').toISOString(), court: { mode: 'default' } as never, revision }
    await as(c)('availability.add', { ...oneOff, recurrence: 'once' } as never)
    expect(windows(await read(c, '2026-12-07', '2026-12-07'), '2026-12-07')).toContain('13:00-14:00')
    const r1 = await read(c, '2026-12-07', '2026-12-07')
    await as(c)('availability.block', { date: '2026-12-07', startsAt: at('2026-12-07', '14:00').toISOString(), endsAt: at('2026-12-07', '15:00').toISOString(), recurrence: 'once', revision: (r1 as unknown as { revision: number }).revision } as never)
    const r2 = await read(c, '2026-12-07', '2026-12-07')
    await as(c)('availability.setGap', { gapMinutes: 15, revision: (r2 as unknown as { revision: number }).revision } as never)
    const [gap] = await db.query<{ gap: number }>(`SELECT gap_minutes AS gap FROM providers WHERE id = $1`, [c.providerId])
    expect(gap.gap).toBe(15)
    const past = await as(c)('availability.add', { date: '2026-11-30', startsAt: at('2026-11-30', '15:00').toISOString(), endsAt: at('2026-11-30', '16:00').toISOString(), court: { mode: 'default' } as never, recurrence: 'once', revision: (r2 as unknown as { revision: number }).revision + 1 } as never).then(() => 'written', (e: { status?: number; details?: { reason?: string } }) => `${e.status}:${e.details?.reason}`)
    expect(past).toBe('400:start_passed')
  })
  it('with the fixture off, writes still refuse past days by the wall clock (CTO 09:25: flag OFF identical to wall)', async () => {
    const c = await world()
    // No fixtureClock(): wall now is Dec 8 (fake timers + now() rewrite), so Dec 7 is past.
    const shown = await read(c, '2026-12-07', '2026-12-07')
    expect(shown.days[0]).toMatchObject({ past: true, writable: false })
    const revision = (shown as unknown as { revision: number }).revision
    const fmt = (p: Promise<unknown>) => p.then(() => 'written', (e: { status?: number; details?: { reason?: string } }) => `${e.status}:${e.details?.reason}`)
    const add = await fmt(as(c)('availability.add', { date: '2026-12-07', startsAt: at('2026-12-07', '13:00').toISOString(), endsAt: at('2026-12-07', '14:00').toISOString(), court: { mode: 'default' } as never, recurrence: 'once', revision } as never))
    expect(add).toBe('400:start_passed')
    const block = await fmt(as(c)('availability.block', { date: '2026-12-07', startsAt: at('2026-12-07', '14:00').toISOString(), endsAt: at('2026-12-07', '15:00').toISOString(), recurrence: 'once', revision } as never))
    expect(block).toBe('400:start_passed')
  })

  it('keeps the provider scope and the 42-day bound: a player cannot read it and 43 days is refused, in both modes', async () => {
    const c = await world()
    const player = await makeUser('Vera Viewer')
    const outcome = async () => ({
      player: await as(player)('availability.days', { from: '2026-12-07', to: '2026-12-07' } as never).then(() => 'ok', (e: { status?: number }) => `${e.status}`),
      long: await as(c)('availability.days', { from: '2026-12-01', to: '2027-01-12' } as never).then(() => 'ok', (e: { status?: number; details?: { reason?: string } }) => `${e.status}:${e.details?.reason}`),
      edge: await as(c)('availability.days', { from: '2026-12-01', to: '2027-01-11' } as never).then(() => 'ok', (e: { status?: number }) => `${e.status}`),
    })
    const wall = await outcome()
    fixtureClock()
    const fixture = await outcome()
    expect(fixture).toEqual(wall)
    expect(wall).toEqual({ player: '403', long: '400:range_invalid', edge: 'ok' })
  })
})
