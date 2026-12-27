import { readFileSync } from 'fs'
import net from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { closeDb, db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'
import { addDays } from '@/lib/time'
import { commaNamesOf } from '@/lib/calendar-row'
import { holdScope } from '@/lib/calendar-day-scope'
import { SELF_PLAY_FIXTURE_TITLE, seed, seedSelfPlayFixture } from '../../scripts/seed-data'
import { selfPlayViolations, type FixtureEnv } from '../../scripts/fixture-guard'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { default: CalendarPage } = await import('@/app/(app)/calendar/page')
const { CalendarGrid } = await import('@/components/calendar-grid/calendar-grid')
const { DayScopeProvider } = await import('@/components/calendar-day/day-scope')
const { weekStartOf } = await import('@/server/modules/calendar/coach')
const { WEEK_START } = await import('@/lib/calendar-view')
const weekStart = (date: string) => weekStartOf(date, WEEK_START)

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

type Node = ReactElement<Record<string, unknown>>
function findDeep(node: unknown, match: (el: Node) => boolean, out: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((n) => findDeep(n, match, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as Node
    if (match(el)) out.push(el)
    Object.values((el.props ?? {}) as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, match, out) })
  } else if (node && typeof node === 'object' && Object.getPrototypeOf(node) === Object.prototype) {
    Object.values(node as Record<string, unknown>).forEach((v) => { if (v && typeof v === 'object') findDeep(v, match, out) })
  }
  return out
}

async function page(userId: string, params: Record<string, string>) {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  const shell = (await CalendarPage({ searchParams: Promise.resolve(params) })) as ReactElement<Record<string, unknown>>
  return (typeof shell.type === 'function' ? await (shell.type as (p: unknown) => Promise<unknown>)(shell.props) : shell) as ReactElement
}

const EXPECTED_DELTA: Record<string, number> = { bookings: 1, clients: 1, conversation_members: 2, conversations: 1, messages: 1, notifications: 2, offerings: 1, sessions: 1 }

const actualUrl = new URL(process.env.DATABASE_URL ?? 'postgres://invalid')
const ATTEST: FixtureEnv = {
  VAMO_FIXTURE_OPT_IN: 'self-play', VAMO_FIXTURE_DISPOSABLE_DB: `${actualUrl.hostname}:${actualUrl.port}`, VAMO_FIXTURE_EGRESS: 'allowlisted-policy', PUSH_MODE: 'off', LOG_SINK: 'off',
}

async function withEnv<T>(patch: FixtureEnv, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(patch).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try { return await fn() } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
}

const fixture = (patch: FixtureEnv = {}) => withEnv({ ...Object.fromEntries(LIVE.map((k) => [k, ''])), ...ATTEST, ...patch }, () => seedSelfPlayFixture())

async function fixtureRows(): Promise<unknown> {
  const owners = `(SELECT id FROM providers WHERE user_id IN (SELECT id FROM users WHERE phone IN ('+14155550101', '+14155550102')))`
  const rows = async (sql: string) => (await db.query<{ r: unknown }>(sql)).map((x) => x.r)
  return {
    offerings: await rows(`SELECT to_jsonb(o) AS r FROM offerings o WHERE o.provider_id IN ${owners} ORDER BY o.id`),
    sessions: await rows(`SELECT to_jsonb(s) AS r FROM sessions s WHERE s.provider_id IN ${owners} ORDER BY s.id`),
    bookings: await rows(`SELECT to_jsonb(b) AS r FROM bookings b WHERE b.provider_id IN ${owners} OR b.booked_by_user_id IN (SELECT id FROM users WHERE phone = '+14155550101') ORDER BY b.id`),
    players: await rows(`SELECT to_jsonb(p) AS r FROM players p WHERE p.user_id IN (SELECT id FROM users WHERE phone IN ('+14155550101', '+14155550102')) ORDER BY p.id`),
  }
}

const LIVE = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']

async function tableCounts(): Promise<Record<string, number>> {
  const tables = await db.query<{ name: string }>(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`)
  const out: Record<string, number> = {}
  for (const t of tables) out[t.name] = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${t.name}"`))[0].n
  return out
}

const delta = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries(Object.keys(b).filter((k) => b[k] !== (a[k] ?? 0)).map((k) => [k, b[k] - (a[k] ?? 0)]))

const refuses = async (patch: FixtureEnv, message: RegExp) => {
  const before = { counts: await tableCounts(), rows: await fixtureRows() }
  const queries = vi.spyOn(db, 'query')
  queries.mockClear()
  let asked = -1
  try { await expect(fixture(patch)).rejects.toThrow(message) } finally { asked = queries.mock.calls.length; queries.mockRestore() }
  expect(asked).toBe(0)
  expect(delta(before.counts, await tableCounts())).toEqual({})
  expect(await fixtureRows()).toEqual(before.rows)
}

const count = (text: string, needle: string) => text.split(needle).length - 1

interface Day { date: string; items: { id: string; title: string; side: string; state: string; cancelled: boolean; startsAt: string; endsAt: string; kind: string; who: string | null }[] }
let alex: ProviderActor, sam: ProviderActor
let before: { scopes: unknown[]; weeks: Day[][]; offerings: number; alexOfferings: string[] }

const weekOf = async (start: string): Promise<{ scopes: { key: string; label: string }[]; days: Day[] }> => {
  const r = await as(alex)('calendar.days', { from: start, to: addDays(start, 6) })
  return { scopes: r.scopes, days: r.days as unknown as Day[] }
}

const horizonStarts = async (): Promise<string[]> => {
  const first = weekStart((await db.query<{ d: string }>(`SELECT to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS d`))[0].d)
  return [first, addDays(first, 7), addDays(first, 14)]
}

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  alex = (await byPhone('+14155550101')) as ProviderActor
  sam = (await byPhone('+14155550102')) as ProviderActor
  const starts = await horizonStarts()
  const weeks = await Promise.all(starts.map((s) => weekOf(s)))
  before = {
    scopes: weeks.flatMap((w) => w.scopes),
    weeks: weeks.map((w) => w.days),
    offerings: (await db.query(`SELECT 1 FROM offerings`)).length,
    alexOfferings: (await db.query<{ id: string }>(`SELECT id FROM offerings WHERE provider_id = $1 ORDER BY id`, [alex.providerId])).map((o) => o.id),
  }
}, 180_000)

afterAll(() => { vi.unstubAllEnvs() })

describe('the gap in the default seed', () => {
  it('stock Alex has no self-play, so the coach Calendar offers no I teach or I play for the next three weeks', () => {
    expect(before.scopes).toEqual([])
  })
})

describe('the opt-in self-play fixture', () => {
  let date = ''
  let deltaSeen: Record<string, number> = {}

  it('adds one Sam hitting session and one confirmed cash booking made by Alex as himself, once, with no money moving', async () => {
    const beforeCounts = await tableCounts()
    expect(await fixture()).toBe(true)
    const afterCounts = await tableCounts()
    deltaSeen = delta(beforeCounts, afterCounts)
    expect(await fixture()).toBe(false)
    expect(delta(afterCounts, await tableCounts())).toEqual({})
    const offerings = await db.query<{ id: string; kind: string; audience: string; methods: string; price: number; owner: string }>(
      `SELECT o.id, o.kind, o.audience, array_to_string(o.pay_methods, ',') AS methods, o.price_cents AS price, o.provider_id AS owner FROM offerings o WHERE o.title = $1`, [SELF_PLAY_FIXTURE_TITLE])
    expect(offerings).toHaveLength(1)
    expect(offerings[0]).toMatchObject({ kind: 'hitting', audience: 'adults', methods: 'cash', price: 6000, owner: sam.providerId })
    const sessions = await db.query<{ id: string; day: string; status: string }>(
      `SELECT s.id, to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS day, s.status FROM sessions s WHERE s.offering_id = $1`, [offerings[0].id])
    expect(sessions).toHaveLength(1)
    expect(sessions[0].status).toBe('scheduled')
    date = sessions[0].day
    const bookings = await db.query<{ status: string; method: string; booker: string; self: boolean; pay: string }>(
      `SELECT b.status, b.pay_method AS method, b.booked_by_user_id AS booker, (p.user_id = b.booked_by_user_id) AS self, b.payment_status AS pay
       FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.offering_id = $1`, [offerings[0].id])
    expect(bookings).toEqual([{ status: 'confirmed', method: 'cash', booker: alex.userId, self: true, pay: expect.any(String) }])
    expect((await db.query(`SELECT 1 FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.offering_id = $1`, [offerings[0].id]))).toHaveLength(0)
    expect((await db.query(`SELECT 1 FROM offerings`)).length).toBe(before.offerings + 1)
    expect((await db.query<{ id: string }>(`SELECT id FROM offerings WHERE provider_id = $1 ORDER BY id`, [alex.providerId])).map((o) => o.id)).toEqual(before.alexOfferings)
  })

  it('is on a day inside the next three weeks and does not overlap anything Alex teaches', async () => {
    const starts = await horizonStarts()
    expect(starts.some((s) => date >= s && date <= addDays(s, 6))).toBe(true)
    const week = await weekOf(weekStart(date))
    const day = week.days.find((d) => d.date === date)!
    const play = day.items.filter((i) => i.side === 'play')
    expect(play).toHaveLength(1)
    for (const t of day.items.filter((i) => i.side === 'teach')) expect(t.startsAt >= play[0].endsAt || t.endsAt <= play[0].startsAt, t.title).toBe(true)
  })

  it('makes Alex’s own Day and Week read All, I teach and I play, with exactly one play row (confirmed) and the teaching rows unchanged', async () => {
    const starts = await horizonStarts()
    const weeks = await Promise.all(starts.map((s) => weekOf(s)))
    for (const w of weeks) expect(w.scopes).toEqual([{ key: 'all', label: 'All' }, { key: 'teach', label: 'I teach' }, { key: 'play', label: 'I play' }])
    const rows = weeks.flatMap((w) => w.days.flatMap((d) => d.items))
    const play = rows.filter((i) => i.side === 'play')
    expect(play).toHaveLength(1)
    expect(play[0]).toMatchObject({ state: 'confirmed', cancelled: false })
    expect(play[0].title).toContain(SELF_PLAY_FIXTURE_TITLE)
    expect(rows.filter((i) => i.side === 'family' || i.side === 'other')).toEqual([])
    const teachBefore = before.weeks.flat().flatMap((d) => d.items).map((i) => `${i.id}|${i.side}|${i.state}`).sort()
    const teachAfter = rows.filter((i) => i.side !== 'play').map((i) => `${i.id}|${i.side}|${i.state}`).sort()
    expect(teachAfter).toEqual(teachBefore)
  })

  it('on the rendered coach Calendar: the chips appear, confirmed teaching rows carry their type fill, and the self-play row carries lesson blue', async () => {
    const tree = await page(alex.userId, { view: 'week', date })
    const provider = findDeep(tree, (el) => el.type === DayScopeProvider)[0].props as unknown as { scopes: { key: string; label: string }[]; signature: string }
    expect(provider.scopes.map((s) => s.label)).toEqual(['All', 'I teach', 'I play'])
    const gridProps = findDeep(tree, (el) => el.type === CalendarGrid)[0].props
    const week = await weekOf(weekStart(date))
    const taught = week.days.flatMap((d) => d.items).filter((i) => i.side === 'teach' && (i.state === 'confirmed' || i.state === 'pending') && !i.cancelled)
    const markup = (scope: string) => {
      holdScope(provider.signature, scope as never)
      return renderToStaticMarkup(createElement(DayScopeProvider as never, { scopes: provider.scopes, signature: provider.signature, children: createElement(CalendarGrid as never, gridProps as never) } as never))
    }
    const all = markup('all')
    const teach = markup('teach')
    const play = markup('play')
    const fillOf: Record<string, string> = { lesson: 'bg-[#D5E3F4]', group_lesson: 'bg-[#E4DBF2]', hitting: 'bg-[#FBF1DA]', camp: 'bg-[#DFF3F2]', tournament: 'bg-[#F7E8F6]' }
    const played = week.days.flatMap((d) => d.items).filter((i) => i.side === 'play' && i.state === 'confirmed' && !i.cancelled)
    expect(played).toHaveLength(1)
    const gridKind = (i: { side: string | null; kind: string; who: string | null }) => i.side === 'teach' && i.kind === 'lesson' && commaNamesOf(i.who).length >= 2 ? 'group_lesson' : i.kind
    for (const [kind, fill] of Object.entries(fillOf)) {
      const n = taught.filter((i) => gridKind(i) === kind).length
      const selfBlue = kind === 'lesson' ? played.length : 0
      expect(count(all, fill), kind).toBe(n + selfBlue)
      expect(count(teach, fill), kind).toBe(n)
      expect(count(play, fill), kind).toBe(kind === 'lesson' ? played.length : 0)
    }
    expect(count(all, 'bg-[#dcefe3]')).toBe(0)
    expect(count(teach, 'bg-[#dcefe3]')).toBe(0)
    expect(count(play, 'bg-[#dcefe3]')).toBe(0)
    expect(all).toContain(SELF_PLAY_FIXTURE_TITLE)
    expect(teach).not.toContain(SELF_PLAY_FIXTURE_TITLE)
    expect(play).toContain(SELF_PLAY_FIXTURE_TITLE)
    expect(count(play, 'data-slot=')).toBe(0)
    expect(count(teach, 'data-slot=')).toBe(count(all, 'data-slot='))
  })

  it('writes exactly these rows and nothing else', () => {
    expect(deltaSeen).toEqual(EXPECTED_DELTA)
  })

  it('refuses to run against an empty database', async () => {
    await resetDb()
    await expect(fixture()).rejects.toThrow('Run the seed first.')
  })
})

describe('the fail-closed contract writes nothing when it is not met', () => {
  const bad: [string, FixtureEnv, RegExp][] = [
    ['no explicit opt-in', { VAMO_FIXTURE_OPT_IN: undefined }, /VAMO_FIXTURE_OPT_IN=self-play is required/],
    ['a different opt-in', { VAMO_FIXTURE_OPT_IN: 'paid-lesson' }, /VAMO_FIXTURE_OPT_IN=self-play is required/],
    ['production', { NODE_ENV: 'production' }, /NODE_ENV is production/],
    ['a remote database host', { DATABASE_URL: 'postgres://postgres@db.example.com:5433/postgres', VAMO_FIXTURE_DISPOSABLE_DB: 'db.example.com:5433' }, /loopback host/],
    ['an address that only looks local', { DATABASE_URL: 'postgres://postgres@127.0.0.1.example.com:5433/postgres', VAMO_FIXTURE_DISPOSABLE_DB: '127.0.0.1.example.com:5433' }, /loopback host/],
    ['no port', { DATABASE_URL: 'postgres://postgres@127.0.0.1/postgres', VAMO_FIXTURE_DISPOSABLE_DB: '127.0.0.1:5432' }, /loopback host with an explicit port/],
    ['a non-postgres URL', { DATABASE_URL: 'http://127.0.0.1:5433/' }, /not a postgres URL/],
    ['no database URL', { DATABASE_URL: undefined }, /DATABASE_URL is missing/],
    ['an ownership claim for another port', { VAMO_FIXTURE_DISPOSABLE_DB: '127.0.0.1:1' }, /VAMO_FIXTURE_DISPOSABLE_DB must name the same/],
    ['no ownership claim', { VAMO_FIXTURE_DISPOSABLE_DB: undefined }, /VAMO_FIXTURE_DISPOSABLE_DB must name the same/],
    ['egress contract not declared', { VAMO_FIXTURE_EGRESS: undefined }, /VAMO_FIXTURE_EGRESS=allowlisted-policy is required/],
    ['egress declared open', { VAMO_FIXTURE_EGRESS: 'open' }, /VAMO_FIXTURE_EGRESS=allowlisted-policy is required/],
    ['egress declared blocked, a claim this fixture cannot make', { VAMO_FIXTURE_EGRESS: 'blocked' }, /VAMO_FIXTURE_EGRESS=blocked is not a claim this fixture can make/],
    ['egress contract with different casing', { VAMO_FIXTURE_EGRESS: 'Allowlisted-Policy' }, /VAMO_FIXTURE_EGRESS=allowlisted-policy is required/],
    ['no explicit environment', { NODE_ENV: undefined }, /NODE_ENV must be development or test/],
    ['an environment that is neither development nor test', { NODE_ENV: 'staging' }, /NODE_ENV must be development or test/],
    ['push not explicitly off', { PUSH_MODE: undefined }, /PUSH_MODE=off is required/],
    ['push in log mode', { PUSH_MODE: 'log' }, /PUSH_MODE=off is required/],
    ['push through APNs', { PUSH_MODE: 'apns' }, /PUSH_MODE=off is required/],
    ['LOG_SINK not supplied', { LOG_SINK: undefined }, /LOG_SINK=off must be supplied/],
    ['LOG_SINK on a file', { LOG_SINK: 'file' }, /LOG_SINK=off must be supplied/],
    ...LIVE.map((key): [string, FixtureEnv, RegExp] => [`${key} present`, { [key]: 'x' }, new RegExp(`${key} is set`)]),
  ]

  for (const [label, patch, message] of bad) {
    it(`${label}: refused before any query or write`, async () => { await refuses(patch, message) })
  }

  it('lists every broken condition at once', async () => {
    await refuses({ VAMO_FIXTURE_OPT_IN: undefined, PUSH_MODE: 'log', LOG_SINK: undefined, STRIPE_SECRET_KEY: 'x' }, /OPT_IN.*STRIPE_SECRET_KEY is set.*PUSH_MODE=off.*LOG_SINK=off/)
  })

  it('judges the real process environment and the real database URL, not anything the caller passes: an attestation for another port is refused before the first query', async () => {
    const real = new URL(process.env.DATABASE_URL!)
    const other = `${real.hostname}:${Number(real.port) + 1}`
    expect(ATTEST.VAMO_FIXTURE_DISPOSABLE_DB).toBe(`${real.hostname}:${real.port}`)
    await refuses({ VAMO_FIXTURE_DISPOSABLE_DB: other }, /VAMO_FIXTURE_DISPOSABLE_DB must name the same/)
    await refuses({ DATABASE_URL: `postgres://postgres@${real.hostname}:${Number(real.port) + 1}/postgres` }, /VAMO_FIXTURE_DISPOSABLE_DB must name the same/)
  })

  it('takes no environment argument, so the mutator cannot be handed a friendlier one', () => {
    expect(seedSelfPlayFixture.length).toBe(0)
    const src = readFileSync('scripts/seed-data.ts', 'utf8')
    expect(src).toContain('export async function seedSelfPlayFixture(): Promise<boolean> {\n  assertSelfPlayEnv(process.env)')
  })

  it('the pure validator is the same one the mutator runs, and agrees with it on a good and a bad environment', () => {
    expect(selfPlayViolations({ ...ATTEST, NODE_ENV: 'development', DATABASE_URL: process.env.DATABASE_URL })).toEqual([])
    expect(selfPlayViolations({ ...ATTEST, NODE_ENV: 'development', DATABASE_URL: process.env.DATABASE_URL, PUSH_MODE: 'log' })).toEqual(['PUSH_MODE=off is required'])
  })
})

describe('the allowlisted-policy contract is backed by what the code actually does', () => {
  beforeEach(async () => {
    await resetDb()
    expect(await seed()).toBe(true)
  }, 180_000)

  it('an environment the guard accepts yields dev payments, log email, log sms and push off through the real config', async () => {
    expect(selfPlayViolations({ ...ATTEST, DATABASE_URL: process.env.DATABASE_URL, NODE_ENV: 'development' })).toEqual([])
    const rails = await withEnv({ ...Object.fromEntries(LIVE.map((k) => [k, ''])), ...ATTEST, NODE_ENV: 'development' }, async () => {
      const config = await import('@/server/config')
      return { payments: config.paymentsMode(), email: config.emailMode(), sms: config.smsMode(), push: config.pushMode(), devPayments: config.devPaymentsEnabled() }
    })
    expect(rails).toEqual({ payments: 'dev', email: 'log', sms: 'log', push: 'off', devPayments: true })
  })

  it('the fixture makes no outbound request: every socket it opens is loopback and fetch is never called', async () => {
    await closeDb()
    const targets: string[] = []
    const original = net.Socket.prototype.connect
    const sockets = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (this: net.Socket, ...args: unknown[]) {
      const first = args[0] as { host?: string; path?: string } | number | string | undefined
      const host = typeof first === 'object' && first !== null ? (first.host ?? first.path ?? 'unknown') : typeof args[1] === 'string' ? args[1] : 'localhost'
      targets.push(String(host))
      return (original as (...rest: unknown[]) => net.Socket).apply(this, args)
    })
    const fetches = vi.spyOn(globalThis, 'fetch')
    let created = false
    let fetched = -1
    try { created = await fixture() } finally { fetched = fetches.mock.calls.length; sockets.mockRestore(); fetches.mockRestore() }
    expect(created).toBe(true)
    expect(fetched).toBe(0)
    expect(targets.length).toBeGreaterThan(0)
    expect(targets.filter((host) => !['127.0.0.1', 'localhost', '::1'].includes(host))).toEqual([])
  })
})

describe('a half-made or ambiguous state is never taken for success', () => {
  beforeEach(async () => {
    await resetDb()
    expect(await seed()).toBe(true)
    await fixture()
  }, 180_000)

  const stops = async (message: RegExp) => {
    const before = { counts: await tableCounts(), rows: await fixtureRows() }
    await expect(fixture()).rejects.toThrow(message)
    expect(delta(before.counts, await tableCounts())).toEqual({})
    expect(await fixtureRows()).toEqual(before.rows)
  }

  it('the offering without Alex’s booking stops', async () => {
    await db.query(`DELETE FROM bookings WHERE offering_id IN (SELECT id FROM offerings WHERE title = $1)`, [SELF_PLAY_FIXTURE_TITLE])
    await stops(/exists without exactly one confirmed cash self-booking/)
  }, 120_000)

  it('a cancelled booking stops', async () => {
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE offering_id IN (SELECT id FROM offerings WHERE title = $1)`, [SELF_PLAY_FIXTURE_TITLE])
    await stops(/exists without exactly one confirmed cash self-booking/)
  }, 120_000)

  it('a booking by someone else on it stops', async () => {
    await db.query(`UPDATE bookings SET booked_by_user_id = (SELECT id FROM users WHERE phone = '+14155550103') WHERE offering_id IN (SELECT id FROM offerings WHERE title = $1)`, [SELF_PLAY_FIXTURE_TITLE])
    await stops(/exists without exactly one confirmed cash self-booking/)
  }, 120_000)

  it('a second offering with the same title stops', async () => {
    await db.query(`INSERT INTO offerings SELECT (jsonb_populate_record(NULL::offerings, to_jsonb(o) || jsonb_build_object('id', 'dup-' || o.id))).* FROM offerings o WHERE o.title = $1`, [SELF_PLAY_FIXTURE_TITLE])
    await stops(/more than one Hit with Alex offering/)
  }, 120_000)

  it('a booking that is not this fixture’s offering stops instead of adding a second self-play row', async () => {
    await db.query(`UPDATE offerings SET title = 'Something else' WHERE title = $1`, [SELF_PLAY_FIXTURE_TITLE])
    await stops(/already has a self-play booking that is not this fixture/)
  }, 120_000)
})

describe('a same-titled offering alone is not success', () => {
  it('an empty Hit with Alex offering made through the ordinary command is refused as partial, not reported as already there', async () => {
    await resetDb()
    expect(await seed()).toBe(true)
    const sam = (await byPhone('+14155550102')) as ProviderActor
    await as(sam)('offerings.create', { holidays: 'keep', kind: 'hitting', title: SELF_PLAY_FIXTURE_TITLE, capacity: 1, priceCents: 6000, methods: ['cash'], audience: 'adults', startDate: addDays(new Date().toISOString().slice(0, 10), 3), startTime: '15:00', durationMinutes: 60 })
    const before = { counts: await tableCounts(), rows: await fixtureRows() }
    await expect(fixture()).rejects.toThrow(/exists without exactly one confirmed cash self-booking/)
    expect(delta(before.counts, await tableCounts())).toEqual({})
    expect(await fixtureRows()).toEqual(before.rows)
  }, 180_000)
})

describe('Alex’s own level is checked before anything is written', () => {
  it('no level, or a level outside the hit, stops with zero writes', async () => {
    await resetDb()
    expect(await seed()).toBe(true)
    for (const level of ['NULL', '3.5', '6.5']) {
      await db.query(`UPDATE players SET ntrp = ${level} WHERE user_id = (SELECT id FROM users WHERE phone = '+14155550101')`)
      const before = { counts: await tableCounts(), rows: await fixtureRows() }
      await expect(fixture(), level).rejects.toThrow(/Alex has no level that fits the hit/)
      expect(delta(before.counts, await tableCounts()), level).toEqual({})
      expect(await fixtureRows(), level).toEqual(before.rows)
    }
  }, 180_000)
})

describe('the slot is free for Alex and for Sam, and the fixture does not ask to overlap', () => {
  const slotOf = async () => (await db.query<{ startsAt: Date; endsAt: Date }>(`SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = $1`, [SELF_PLAY_FIXTURE_TITLE]))[0]
  const block = async (who: string, at: Date) => {
    const actor = (await byPhone(who)) as ProviderActor
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((p) => [p.type, p.value]))
    const owner = who.endsWith('0101')
    await as(actor)('offerings.create', { holidays: 'keep', kind: owner ? 'private' : 'hitting', title: 'Blocker', capacity: 1, priceCents: 1000, methods: ['cash'], audience: 'adults',
      ...(owner ? {} : { levelSystem: 'ntrp', levelMin: 4.5, levelMax: 6 }), startDate: `${parts.year}-${parts.month}-${parts.day}`, startTime: `${parts.hour}:${parts.minute}`, durationMinutes: 60, allowOverlap: true })
  }

  it('moves to another time when the first choice is taken by Sam, and again when it is taken by Alex', async () => {
    await resetDb(); expect(await seed()).toBe(true)
    await fixture()
    const first = await slotOf()
    for (const who of ['+14155550102', '+14155550101']) {
      await resetDb(); expect(await seed()).toBe(true)
      await block(who, first.startsAt)
      await fixture()
      const moved = await slotOf()
      expect(moved.startsAt.getTime(), who).not.toBe(first.startsAt.getTime())
      const clash = await db.query(`SELECT 1 FROM sessions s JOIN providers p ON p.id = s.provider_id WHERE s.status = 'scheduled' AND s.starts_at < $2 AND s.ends_at > $1 AND s.offering_id NOT IN (SELECT id FROM offerings WHERE title = $3) AND p.user_id IN (SELECT id FROM users WHERE phone IN ('+14155550101', '+14155550102'))`, [moved.startsAt, moved.endsAt, SELF_PLAY_FIXTURE_TITLE])
      expect(clash, who).toEqual([])
    }
  }, 300_000)

  it('does not pass allowOverlap on the offering', () => {
    const src = readFileSync('scripts/seed-data.ts', 'utf8')
    const fixture = src.slice(src.indexOf('export async function seedSelfPlayFixture'), src.indexOf('export const SEEDED'))
    expect(fixture).not.toContain('allowOverlap')
    expect(fixture).toContain("openForAll([alex.providerId, sam.providerId], 2, '15:00', 60)")
  })
})
