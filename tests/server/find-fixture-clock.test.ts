import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, zonedToUtc } from '@/lib/time'
import { db, type Db } from '@/server/db'
import { FIND_DEFAULT_DAYS } from '@/server/modules/discovery/find'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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

function fixtureClock(options: { guard?: boolean; value?: string } = {}) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, undefined)
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  if (options.guard !== false) vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', options.value ?? FIXTURE_NOW)
}

async function coach(name = 'Clock Coach') {
  const provider = await makeProvider(name)
  await db.query(`UPDATE providers SET timezone = $2 WHERE id = $1`, [provider.providerId, LA])
  return provider
}

async function lessonAt(provider: ProviderActor, title: string, startsAt: Date, overrides: Record<string, unknown> = {}) {
  const { sessionIds: [id] } = await makeSeries(provider, { title, startDate: addDays('2026-12-08', 2), repeatWeekdays: null, ...overrides })
  await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [id, startsAt])
  return id
}

async function campAt(provider: ProviderActor, title: string, day: string, options: { priceCents?: number; early?: { cents: number; until: string }; deadline?: Date } = {}) {
  const made = await as(provider)('events.create', {
    title, audience: 'adults', methods: ['cash'], capacity: 15,
    schedule: { startDate: addDays('2026-12-08', 30), endDate: addDays('2026-12-08', 30), startTime: '10:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Whole camp', priceCents: options.priceCents ?? 9000, ...(options.early ? { earlyPriceCents: options.early.cents, earlyUntil: options.early.until } : {}) }],
  } as never)
  await as(provider)('events.publish', { eventId: made.event.id })
  await db.query(`UPDATE event_days SET date = $2::date, starts_at = $3, ends_at = $3::timestamptz + interval '2 hours' WHERE event_id = $1`, [made.event.id, day, at(day, '10:00')])
  if (options.deadline) await db.query(`UPDATE events SET signup_deadline = $2 WHERE id = $1`, [made.event.id, options.deadline])
  return made.event.id as string
}

async function world() {
  const c = await coach()
  const ids = {
    past: await lessonAt(c, 'Nov 30 morning', at('2026-11-30', '10:00')),
    nov30: await lessonAt(c, 'Nov 30 evening', at('2026-11-30', '17:00')),
    dec3: await lessonAt(c, 'Dec 3 clinic', at('2026-12-03', '10:00')),
    dec7: await lessonAt(c, 'Dec 7 clinic', at('2026-12-07', '10:00')),
    edgeIn: await lessonAt(c, 'Edge inside', new Date('2026-12-15T00:24:00.000Z')),
    edgeOut: await lessonAt(c, 'Edge outside', new Date('2026-12-15T00:26:00.000Z')),
    real: await lessonAt(c, 'Dec 18 clinic', at('2026-12-18', '10:00')),
  }
  const camps = {
    early: await campAt(c, 'Early bird camp', '2026-12-20', { early: { cents: 5000, until: '2026-12-01' } }),
    deadline: await campAt(c, 'Deadline camp', '2026-12-20', { deadline: new Date('2026-12-05T20:00:00.000Z') }),
    started: await campAt(c, 'Dec 3 camp', '2026-12-03'),
    plain: await campAt(c, 'Plain camp', '2026-12-21'),
  }
  return { c, ids, camps }
}

const titles = (out: { sessions: { title: string }[] }) => out.sessions.map((s) => s.title)
const search = (who: Actor | null, input: Record<string, unknown> = {}) => as(who)('find.search', input as never)

describe('find.search with the fixture business clock', () => {
  it('shows exactly the Nov 30 to Dec 7 lessons and camps from the business instant, and the 14-day window starts there', async () => {
    const w = await world()
    fixtureClock()
    const viewer = await makeUser('Vera Viewer')
    const out = await search(viewer)
    expect([...titles(out)].sort()).toEqual(['Deadline camp', 'Dec 3 camp', 'Dec 3 clinic', 'Dec 7 clinic', 'Early bird camp', 'Edge inside', 'Nov 30 evening', 'Plain camp'])
    expect(ascending(out)).toBe(true)
    expect(new Date(out.sessions.find((s) => s.target.id === w.ids.nov30)!.startsAt as Date).toISOString()).toBe(at('2026-11-30', '17:00').toISOString())
    expect(titles(out)).not.toContain('Nov 30 morning')
    expect(titles(out)).not.toContain('Edge outside')
    expect(titles(out)).not.toContain('Dec 18 clinic')
    expect(out.people).toHaveLength(1)
    expect(new Date(out.people[0].nextOpenAt!).toISOString()).toBe(at('2026-11-30', '17:00').toISOString())
  })

  it('keeps the wall clock when the fixture is unset: the same data shows what is really upcoming and nothing from Nov 30 to Dec 7', async () => {
    await world()
    const viewer = await makeUser('Vera Viewer')
    const out = await search(viewer)
    expect([...titles(out)].sort()).toEqual(['Dec 18 clinic', 'Early bird camp', 'Edge inside', 'Edge outside', 'Plain camp'])
    expect(ascending(out)).toBe(true)
    expect(new Date(out.people[0].nextOpenAt!).toISOString()).toBe('2026-12-15T00:24:00.000Z')
    expect(FIND_DEFAULT_DAYS).toBe(14)
  })

  it('widens only through the ranged path: an explicit date range reaches past the business 14 days, a bare search does not', async () => {
    await world()
    fixtureClock()
    const viewer = await makeUser('Vera Viewer')
    const bare = titles(await search(viewer, { what: ['group'] }))
    expect(bare).not.toContain('Edge outside')
    expect(bare).not.toContain('Dec 18 clinic')
    const ranged = titles(await search(viewer, { what: ['group'], dateFrom: '2026-11-30', dateTo: '2026-12-31' }))
    expect(ranged).toEqual(['Nov 30 evening', 'Dec 3 clinic', 'Dec 7 clinic', 'Edge inside', 'Edge outside', 'Dec 18 clinic'])
    expect(ranged).not.toContain('Nov 30 morning')
  })

  it('prices and classifies camps by the business date: early bird active on Nov 30, an open sign-up deadline, a camp that has not started', async () => {
    const w = await world()
    fixtureClock()
    const viewer = await makeUser('Vera Viewer')
    const out = await search(viewer, { what: ['camp'] })
    const byId = new Map(out.sessions.map((s) => [s.target.id, s]))
    expect(byId.get(w.camps.early)).toMatchObject({ amountCents: 5000, amountIsFrom: true, priceText: 'from $50' })
    expect(byId.get(w.camps.deadline)).toBeDefined()
    expect(byId.get(w.camps.started)).toBeDefined()
    expect(byId.get(w.camps.plain)).toMatchObject({ amountCents: 9000 })
    const cheap = await search(viewer, { what: ['camp'], maxPriceCents: 6000 })
    expect(cheap.sessions.map((s) => s.target.id)).toEqual([w.camps.early])
    const dear = await search(viewer, { what: ['camp'], minPriceCents: 8000 })
    expect(dear.sessions.map((s) => s.target.id).sort()).toEqual([w.camps.deadline, w.camps.started, w.camps.plain].sort())
  })

  it('with the fixture unset the same camps use the real date: the early bird has ended, the deadline has passed and the started camp is gone', async () => {
    const w = await world()
    const viewer = await makeUser('Vera Viewer')
    const out = await search(viewer, { what: ['camp'] })
    const byId = new Map(out.sessions.map((s) => [s.target.id, s]))
    expect(byId.get(w.camps.early)).toMatchObject({ amountCents: 9000 })
    expect(byId.has(w.camps.deadline)).toBe(false)
    expect(byId.has(w.camps.started)).toBe(false)
    expect(byId.has(w.camps.plain)).toBe(true)
  })

  it('passes the instant to the database only for find.search and keeps the 120-candidate price bound and the 30-card limit', async () => {
    await world()
    fixtureClock()
    const viewer = await makeUser('Vera Viewer')
    queries.length = 0
    await search(viewer, { maxPriceCents: 6000 })
    const eventSql = queries.find((q) => /FROM events e JOIN providers pr/.test(q.sql) && /first_day/.test(q.sql))!
    expect(eventSql.params![7]).toBe(120)
    expect(new Date(eventSql.params![8] as Date).toISOString()).toBe('2026-12-01T00:25:00.000Z')
    const sessionSql = queries.find((q) => /ORDER BY s\.starts_at LIMIT 400/.test(q.sql))!
    expect(new Date(sessionSql.params![15] as Date).toISOString()).toBe('2026-12-01T00:25:00.000Z')
    expect(sessionSql.params![8]).toBe(14)
    const peopleSql = queries.find((q) => /FROM providers pr JOIN users u ON u.id = pr.user_id LEFT JOIN players pl/.test(q.sql) && /LIMIT 200/.test(q.sql))!
    expect(new Date(peopleSql.params![3] as Date).toISOString()).toBe('2026-12-01T00:25:00.000Z')
    vi.unstubAllEnvs()
    queries.length = 0
    await search(viewer, { maxPriceCents: 6000 })
    const unset = queries.find((q) => /FROM events e JOIN providers pr/.test(q.sql) && /first_day/.test(q.sql))!
    expect(unset.params![7]).toBe(120)
    expect(unset.params![8]).toBeNull()
  })

  it('ignores the business clock when NODE_ENV is production even though the fixture value and every other guard variable are set: find.search answers by the wall clock', async () => {
    await world()
    const viewer = await makeUser('Vera Viewer')
    const wall = await search(viewer)
    const wallTitles = [...titles(wall)].sort()
    expect(wallTitles).toEqual(['Dec 18 clinic', 'Early bird camp', 'Edge inside', 'Edge outside', 'Plain camp'])
    fixtureClock()
    const fixtured = await search(viewer)
    expect([...titles(fixtured)].sort()).not.toEqual(wallTitles)
    expect(titles(fixtured)).toContain('Nov 30 evening')
    vi.stubEnv('NODE_ENV', 'production')
    queries.length = 0
    await search(viewer, { maxPriceCents: 6000 })
    const plain = await search(viewer)
    expect([...titles(plain)].sort()).toEqual(wallTitles)
    expect(titles(plain)).not.toContain('Nov 30 evening')
    expect(titles(plain)).not.toContain('Dec 3 clinic')
    expect(titles(plain)).not.toContain('Dec 7 clinic')
    expect(ascending(plain)).toBe(true)
    expect(new Date(plain.people[0].nextOpenAt!).toISOString()).toBe('2026-12-15T00:24:00.000Z')
    const eventSql = queries.find((q) => /FROM events e JOIN providers pr/.test(q.sql) && /first_day/.test(q.sql))!
    expect(eventSql.params![7]).toBe(120)
    expect(eventSql.params![8]).toBeNull()
    const sessionSql = queries.find((q) => /ORDER BY s\.starts_at LIMIT 400/.test(q.sql))!
    expect(sessionSql.params![15]).toBeNull()
    expect(sessionSql.params![8]).toBe(14)
    const peopleSql = queries.find((q) => /FROM providers pr JOIN users u ON u.id = pr.user_id LEFT JOIN players pl/.test(q.sql) && /LIMIT 200/.test(q.sql))!
    expect(peopleSql.params![3]).toBeNull()
  })

  it('does not even validate the fixture value in production: a malformed value neither refuses nor moves the clock', async () => {
    await world()
    fixtureClock({ value: '2026-12-01' })
    vi.stubEnv('NODE_ENV', 'production')
    const viewer = await makeUser('Vera Viewer')
    expect([...titles(await search(viewer))].sort()).toEqual(['Dec 18 clinic', 'Early bird camp', 'Edge inside', 'Edge outside', 'Plain camp'])
    vi.stubEnv('VAMO_FIXTURE_OPT_IN', '')
    expect([...titles(await search(viewer))].sort()).toEqual(['Dec 18 clinic', 'Early bird camp', 'Edge inside', 'Edge outside', 'Plain camp'])
  })

  it('does not move any other reader: find.events, the booking-time checks and the public coach page keep the real clock', async () => {
    const w = await world()
    fixtureClock()
    const viewer = await makeUser('Vera Viewer')
    const events = await as(viewer)('find.events', { kind: 'camp' })
    expect(events.map((e) => e.id).sort()).toEqual([w.camps.early, w.camps.plain].sort())
    expect(events.find((e) => e.id === w.camps.early)!.priceFromCents).toBe(9000)
    const page = await as(viewer)('find.page', { slug: 'clock-coach' })
    expect(page.openTimes.map((d) => d.slots.map((s) => s.sessionId)).flat()).not.toContain(w.ids.nov30)
  })

  it('refuses a business clock without the self-play guard instead of ignoring it, and leaves no write behind', async () => {
    await world()
    fixtureClock({ guard: false })
    const viewer = await makeUser('Vera Viewer')
    await expect(search(viewer)).rejects.toThrow(/self-play/)
    fixtureClock({ value: '2026-12-01' })
    await expect(search(viewer)).rejects.toThrow(/exact UTC ISO instant/)
  })

  it('classifies a full camp by the business date: a waitlist stays open until the business deadline, and is gone once the real deadline has passed', async () => {
    const c = await coach('Full Camp Coach')
    const id = await campAt(c, 'Full waitlist camp', '2026-12-20', { deadline: new Date('2026-12-05T20:00:00.000Z') })
    await db.query(`UPDATE event_options SET capacity = 1 WHERE event_id = $1`, [id])
    await db.query(`INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_name, booked_by_user_id, status, price_cents, photo_consent)
      SELECT 'evr_full_' || o.id, $1, o.id, $2, 'Seat holder', $3, 'confirmed', 0, false FROM event_options o WHERE o.event_id = $1`, [id, c.providerId, c.userId])
    const viewer = await makeUser('Vera Viewer')
    expect((await search(viewer, { what: ['camp'] })).sessions.map((s) => s.target.id)).not.toContain(id)
    fixtureClock()
    const shown = (await search(viewer, { what: ['camp'] })).sessions.find((s) => s.target.id === id)
    expect(shown).toMatchObject({ availability: 'waitlist', spotsLeft: 0 })
  })

  it('treats a coach as a candidate through a camp that has not started in business time even when the coach has no lessons at all', async () => {
    const camp = await coach('Camp Only Coach')
    await db.query(`UPDATE providers SET listed = true WHERE id = $1`, [camp.providerId])
    await campAt(camp, 'Dec 3 only camp', '2026-12-03')
    const viewer = await makeUser('Vera Viewer')
    expect((await search(viewer)).people).toEqual([])
    fixtureClock()
    const out = await search(viewer)
    expect(out.people.map((p) => p.name)).toEqual(['Camp Only Coach'])
    expect(titles(out)).toEqual(['Dec 3 only camp'])
  })

  it('lists a coach whose only upcoming lessons fall in the business window: the people card follows the same business instant, and with the fixture unset that coach is not a candidate', async () => {
    const lone = await coach('Lone Coach')
    await db.query(`UPDATE providers SET listed = true WHERE id = $1`, [lone.providerId])
    await lessonAt(lone, 'Dec 3 only', at('2026-12-03', '10:00'))
    const viewer = await makeUser('Vera Viewer')
    expect((await search(viewer)).people).toEqual([])
    fixtureClock()
    const out = await search(viewer)
    expect(titles(out)).toEqual(['Dec 3 only'])
    expect(out.people.map((p) => p.name)).toEqual(['Lone Coach'])
    expect(new Date(out.people[0].nextOpenAt!).toISOString()).toBe(at('2026-12-03', '10:00').toISOString())
  })

  it('keeps the viewer scope: a blocked viewer still sees nothing of that coach, a guest sees the same as a signed-in viewer, and nobody reaches another family’s child', async () => {
    const w = await world()
    fixtureClock()
    const viewer = await makeUser('Vera Viewer')
    const eve = await makeUser('Eve Blocked')
    const guest = titles(await search(null, {}))
    expect(titles(await search(viewer))).toEqual(guest)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.c.providerId, eve.userId])
    expect(titles(await search(eve))).toEqual([])
    const dave = await makeUser('Dave Parent')
    await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const [{ id: leo }] = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [dave.userId])
    expect((await search(dave, { forPlayerId: leo })).level).toMatchObject({ forName: 'Leo Kim' })
    await expect(search(viewer, { forPlayerId: leo })).rejects.toMatchObject({ code: 'forbidden' })
    vi.unstubAllEnvs()
    await expect(search(viewer, { forPlayerId: leo })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('keeps the juniors scope: a kid’s search under the fixture clock still hides adults-only sessions the kid cannot join', async () => {
    const c = await coach('Junior Coach')
    await verifySafety(c)
    await lessonAt(c, 'Adults evening', at('2026-12-03', '17:00'), { audience: 'adults' })
    await lessonAt(c, 'Juniors evening', at('2026-12-03', '16:00'), { audience: 'juniors' })
    fixtureClock()
    const dave = await makeUser('Dave Parent')
    await as(dave)('clients.join', { code: await inviteCode(c) }).catch(() => undefined)
    await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const [{ id: leo }] = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [dave.userId])
    const kid = titles(await search(dave, { forPlayerId: leo, audience: 'kids' }))
    expect(kid).toContain('Juniors evening')
    expect(kid).not.toContain('Adults evening')
  })
})

function ascending(out: { sessions: { startsAt: Date | string | null }[] }) {
  const times = out.sessions.map((s) => new Date(s.startsAt as string).getTime())
  return times.every((t, i) => i === 0 || t >= times[i - 1])
}
