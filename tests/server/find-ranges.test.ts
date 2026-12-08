import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, weekdayOf, zonedToUtc } from '@/lib/time'
import type { CommandInput } from '@/server/commands/registry'
import type { ProviderActor } from '@/server/commands/define'
import { db, type Db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const NOW = '2026-03-01T20:00:00.000Z'
const ZONE = 'America/Los_Angeles'
const day = (offset: number) => addDays('2026-03-01', offset)
const dates = (from: number, to = from) => ({ dateFrom: day(from), dateTo: day(to) })
const minutes = (from: number, to = from) => ({ timeFromMinutes: from, timeToMinutes: to })
const price = (min: number, max = min) => ({ minPriceCents: min, maxPriceCents: max })
const search = as(null)

beforeEach(async () => {
  await resetDb()
  await db.query(`SET TIME ZONE 'UTC'`)
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] })
  // Freeze the database predicates too, without changing the shipped clock or replacing any query results.
  const query = db.query
  vi.spyOn(db, 'query').mockImplementation(((sql, params) =>
    query(sql.replace(/\bnow\(\)/gi, `TIMESTAMPTZ '${NOW}'`), params)) as Db['query'])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function coach(name = 'Range Coach') {
  const provider = await makeProvider(name)
  await db.query(`UPDATE providers SET timezone = $2 WHERE id = $1`, [provider.providerId, ZONE])
  return provider
}

async function lessonAt(provider: ProviderActor, title: string, startsAt: Date, overrides: Record<string, unknown> = {}) {
  const { sessionIds: [id] } = await makeSeries(provider, { title, startDate: day(2), repeatWeekdays: null, ...overrides })
  await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [id, startsAt])
  return id
}

async function event(provider: ProviderActor, title: string, input: Partial<CommandInput<'events.create'>> = {}) {
  const result = await as(provider)('events.create', {
    title, audience: 'adults', methods: [], capacity: 15,
    schedule: { startDate: day(16), endDate: day(16), startTime: '17:00', endTime: '19:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole event', priceCents: 0 }], ...input,
  })
  await as(provider)('events.publish', { eventId: result.event.id })
  return result.event.id
}

// Seed a deterministic ranking cheaply; use real registration/card paths for the dynamic-price cases below.
async function rankedCamps(provider: ProviderActor, prices: number[]) {
  await db.query(`INSERT INTO events (id, creator_provider_id, kind, status, title, timezone, pay_methods, capacity)
    SELECT 'evt_rank_' || lpad(n::text, 3, '0'), $1, 'camp', 'published', 'Ranked camp', $3, ARRAY['cash'], 15
    FROM unnest($2::int[]) WITH ORDINALITY AS prices(cents, n)`, [provider.providerId, prices, ZONE])
  await db.query(`INSERT INTO event_days (id, event_id, date, starts_at, ends_at)
    SELECT 'evd_' || e.id, e.id, $2::date, $3::timestamptz + make_interval(mins => CASE WHEN right(e.id, 3) = '033' THEN 32 ELSE right(e.id, 3)::int END),
      $3::timestamptz + interval '4 hours' FROM events e WHERE e.creator_provider_id = $1`, [provider.providerId, day(3), zonedToUtc(day(3), '10:00', ZONE)])
  await db.query(`INSERT INTO event_options (id, event_id, label, price_cents, day_ids)
    SELECT 'eop_' || e.id, e.id, 'Whole camp', cents, ARRAY['evd_' || e.id]
    FROM unnest($2::int[]) WITH ORDINALITY AS prices(cents, n)
    JOIN events e ON e.id = 'evt_rank_' || lpad(n::text, 3, '0') WHERE e.creator_provider_id = $1`, [provider.providerId, prices])
  await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status)
    SELECT 'eho_' || id, id, $2, 'creator', 'accepted' FROM events WHERE creator_provider_id = $1`, [provider.providerId, provider.userId])
}

describe('Find additive ranges', () => {
  it('ANDs inclusive local dates, minutes, and prices with legacy weekday/time filters on concrete occurrences', async () => {
    const provider = await coach()
    const { sessionIds } = await makeSeries(provider, {
      title: 'Weekly', startDate: day(1), endDate: day(22), repeatWeekdays: [weekdayOf(day(1))],
      startTime: '17:00', priceCents: 4000, methods: ['cash'],
    })
    const lower = await lessonAt(provider, 'Lower date and upper minute', zonedToUtc(day(14), '17:01', ZONE), { priceCents: 5000, methods: ['cash'] })
    await lessonAt(provider, 'Too early', zonedToUtc(day(15), '16:59', ZONE), { priceCents: 4500, methods: ['cash'] })
    await lessonAt(provider, 'Too late', zonedToUtc(day(15), '17:02', ZONE), { priceCents: 4500, methods: ['cash'] })
    await lessonAt(provider, 'Too cheap', zonedToUtc(day(15), '17:00', ZONE), { priceCents: 3999, methods: ['cash'] })
    await lessonAt(provider, 'Too expensive', zonedToUtc(day(15), '17:00', ZONE), { priceCents: 5001, methods: ['cash'] })
    const input = { ...dates(14, 15), ...minutes(1020, 1021), minPriceCents: 4000, maxPriceCents: 5000 }
    const result = await search('find.search', input)
    expect(result.sessions.map((s) => [s.sessionId, s.amountCents])).toEqual([[lower, 5000], [sessionIds[2], 4000]])
    expect(result.sessions[1]).toMatchObject({ weekly: true, timezone: ZONE, startsAt: new Date('2026-03-17T00:00:00.000Z') })
    expect(result.people.map((p) => p.providerId)).toEqual([provider.providerId])
    expect((await search('find.search', { ...input, days: [weekdayOf(day(15))], times: ['evening'] })).sessions.map((s) => s.sessionId)).toEqual([sessionIds[2]])
    expect((await search('find.search', { ...input, times: ['afternoon'] })).sessions).toEqual([])
    expect((await search('find.search', { ...dates(15), ...minutes(1020), minPriceCents: 5001 })).sessions.map((s) => s.title)).toEqual(['Too expensive'])
  })

  it('keeps the no-range 14-day session window, extends through local midnight, and caps it at 90 days', async () => {
    const provider = await coach()
    await lessonAt(provider, 'Started today', new Date('2026-03-01T19:59:00Z'))
    await lessonAt(provider, 'Exactly now', new Date(NOW))
    const today = await lessonAt(provider, 'Later today', new Date('2026-03-01T20:01:00Z'))
    const before14 = await lessonAt(provider, 'Before day 14 cutoff', new Date('2026-03-15T19:59:00Z'))
    const at14 = await lessonAt(provider, 'At day 14 cutoff', new Date('2026-03-15T20:00:00Z'))
    const lastMinute = await lessonAt(provider, 'Last minute on dateTo', zonedToUtc(day(16), '23:59', ZONE))
    await lessonAt(provider, 'Next local day', zonedToUtc(day(17), '00:00', ZONE))
    const before90 = await lessonAt(provider, 'Before cap', new Date('2026-05-30T19:59:00Z'))
    await lessonAt(provider, 'At cap', new Date('2026-05-30T20:00:00Z'))
    await lessonAt(provider, 'After cap', new Date('2026-05-30T20:01:00Z'))
    const ids = async (input: CommandInput<'find.search'>) => (await search('find.search', input)).sessions.map((s) => s.sessionId)
    expect(await ids({})).toEqual([today, before14])
    expect(await ids({ ...minutes(0, 1439) })).toEqual([today, before14])
    expect(await ids(dates(0))).toEqual([today])
    expect(await ids(dates(14, 16))).toEqual([before14, at14, lastMinute])
    expect(await ids(dates(89, 92))).toEqual([before90])
  })

  it('matches actual camp days and first-day local time, compares from-price, and also filters tournaments', async () => {
    const provider = await coach()
    const camp = await event(provider, 'Split-week camp', {
      methods: ['cash'], options: [{ label: 'Base', priceCents: 4000 }, { label: 'Plus', priceCents: 7500 }],
      schedule: { startDate: day(15), endDate: day(17), weekdays: [weekdayOf(day(15)), weekdayOf(day(17))], startTime: '17:00', endTime: '19:00' },
    })
    await db.query(`UPDATE event_days SET starts_at = $3, ends_at = $3::timestamptz + interval '2 hours' WHERE event_id = $1 AND date = $2`,
      [camp, day(17), zonedToUtc(day(17), '18:30', ZONE)])
    const match = await event(provider, 'Local tournament', {
      kind: 'match', methods: ['cash'],
      schedule: { startDate: day(17), endDate: day(17), startTime: '17:00', endTime: '19:00' },
      options: [{ label: 'Open singles', priceCents: 5000, capacity: 8, division: { format: 'singles', gender: 'open' } }],
    })
    const input = { ...dates(17), ...minutes(1020), minPriceCents: 4000, maxPriceCents: 5000 }
    const result = await search('find.search', input)
    expect(result.sessions.map((s) => [s.eventId, s.kind, s.amountCents, s.amountIsFrom])).toEqual([
      [camp, 'camp', 4000, true], [match, 'tournament', 5000, true],
    ])
    expect(result.sessions[0]).toMatchObject({ dayCount: 2, startsAt: new Date('2026-03-17T00:00:00Z'), timezone: ZONE })
    expect((await search('find.search', { what: ['camp'], ...dates(16) })).sessions).toEqual([])
    expect((await search('find.search', { what: ['camp'], ...dates(17), ...minutes(1110) })).sessions).toEqual([])
    expect((await search('find.search', { what: ['camp'], ...dates(17), minPriceCents: 4001 })).sessions).toEqual([])
    expect((await search('find.search', { what: ['camp'], ...input, days: [weekdayOf(day(15))], times: ['evening'] })).sessions.map((s) => s.eventId)).toEqual([camp])
    expect((await search('find.search', { what: ['camp'], ...input, days: [weekdayOf(day(17))] })).sessions).toEqual([])
    await db.query(`UPDATE event_days SET status = 'cancelled' WHERE event_id = $1 AND date = $2`, [camp, day(17)])
    expect((await search('find.search', { what: ['camp'], ...dates(17) })).sessions).toEqual([])
  })

  it('preserves the public viewer, managed-player, audience, level, and block rules with or without ranges', async () => {
    const provider = await coach()
    const blocked = await coach('Blocked Coach')
    await verifySafety(provider)
    const parent = await makeUser('Guardian')
    const other = await makeUser('Other Adult')
    const junior = await as(parent)('family.addJunior', { displayName: 'Junior', birthDate: '2016-08-01', guardianConsent: true, level: { tier: 'green_ball' } })
    await as(parent)('clients.join', { code: await inviteCode(provider), playerId: junior.id })
    const at = zonedToUtc(day(3), '17:00', ZONE)
    const kids = await lessonAt(provider, 'Kids', at, { audience: 'juniors', levelTiers: ['green_ball'] })
    const adult = await lessonAt(provider, 'Adult', at)
    const advanced = await lessonAt(provider, 'Advanced', at, { startTime: '19:00', levelTiers: ['advanced'] })
    const hidden = await lessonAt(blocked, 'Hidden from guardian', at)
    const hiddenEvent = await event(blocked, 'Hidden camp', { schedule: { startDate: day(3), endDate: day(3), startTime: '17:00', endTime: '18:00' } })
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [blocked.userId, parent.userId])
    const titleOrder = (cards: { title: string }[]) => cards.map((c) => c.title).sort()
    for (const filters of [{}, { ...dates(3), ...minutes(1020), ...price(0) }]) {
      const managed = await as(parent)('find.search', { ...filters, forPlayerId: junior.id })
      expect(managed.level).toEqual({ forName: 'Junior', text: 'Green ball' })
      expect(managed.yourCoaches.map((p) => p.providerId)).toEqual([provider.providerId])
      expect(managed.sessions.map((s) => s.sessionId)).toEqual([kids])
      expect((await as(parent)('find.search', { ...filters, forPlayerId: junior.id, audience: 'adults', matchLevel: false })).sessions).toEqual([])
      expect((await as(parent)('find.search', filters)).sessions.map((s) => s.sessionId)).toEqual([adult])
      expect(titleOrder((await as(parent)('find.search', { ...filters, matchLevel: false })).sessions)).toEqual(['Adult', 'Advanced'])
      expect((await as(parent)('find.search', { ...filters, matchLevel: false })).sessions.find((s) => s.sessionId === advanced)?.needsOk).toBe('Range will need to OK it')
      expect((await as(parent)('find.search', { ...filters, forPlayerId: null })).level).toBeNull()
      await expect(as(other)('find.search', { ...filters, forPlayerId: junior.id })).rejects.toMatchObject({ status: 403 })
      const guest = await search('find.search', { ...filters, forPlayerId: junior.id })
      expect(guest.level).toBeNull()
      expect(guest.yourCoaches).toEqual([])
      expect(guest.sessions).toEqual(expect.arrayContaining([expect.objectContaining({ sessionId: hidden }), expect.objectContaining({ eventId: hiddenEvent })]))
    }
  })

  it.each([
    ['minimum', 1000, { minPriceCents: 4900 }],
    ['maximum', 9000, { maxPriceCents: 4900 }],
  ] as const)('finds ranked camps beyond 30 for a %s price without hydrating rejected cards', async (_bound, rejected, filter) => {
    const provider = await coach()
    await rankedCamps(provider, [...Array<number>(31).fill(rejected), 4900, 4900, ...Array<number>(89).fill(rejected), 4900])
    const input = { what: ['camp' as const] }
    const calls = vi.mocked(db.query).mock.calls
    const start = calls.length
    const ranged = await search('find.search', { ...input, ...filter })
    expect(ranged.sessions.map((s) => [s.eventId, s.amountCents])).toEqual([['evt_rank_032', 4900], ['evt_rank_033', 4900]])
    expect(ranged.sessions[0].startsAt).toEqual(ranged.sessions[1].startsAt)
    const reads = calls.slice(start)
    const batches = reads.filter(([sql]) => /FROM event_(days d|options o) WHERE [do]\.event_id = ANY/.test(sql))
    expect(batches).toHaveLength(2)
    expect(batches.map(([, params]) => (params?.[0] as string[]).length)).toEqual([120, 120])
    expect(reads).toHaveLength(15) // candidate + 2 price reads + 2 * 5 card reads + host and people lookups

    const denseStart = calls.length
    expect((await search('find.search', { ...input, minPriceCents: 1 })).sessions.map((s) => s.eventId))
      .toEqual(Array.from({ length: 30 }, (_, i) => `evt_rank_${String(i + 1).padStart(3, '0')}`))
    expect(calls.length - denseStart).toBe(155) // never hydrate more than 30 full cards for one kind
    const legacyStart = calls.length
    const legacy = (await search('find.search', input)).sessions.map((s) => s.eventId)
    expect(calls.length - legacyStart).toBe(153) // no batched price reads when no price input was sent
    expect((await search('find.events', { kind: 'camp' })).map((e) => e.id)).toEqual(legacy)
    expect(legacy).toHaveLength(30)
  })

  it('uses the same from-price as event cards after a full option, early bird pricing, cancellation and withdrawal', async () => {
    const provider = await coach()
    const player = await makeUser('Signup Player')
    const id = await event(provider, 'Dynamic from price', {
      methods: ['cash'],
      schedule: { startDate: day(3), endDate: day(4), startTime: '17:00', endTime: '19:00' },
      options: [
        { label: 'Limited', priceCents: 1000, capacity: 1 },
        { label: 'Standard', priceCents: 9000, earlyPriceCents: 8000, earlyUntil: day(0) },
      ],
    })
    await db.query(`INSERT INTO event_registrations
      (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents, photo_consent, pay_method)
      SELECT 'erg_range_full', event_id, id, $2, $3, 'Signup Player', $4, 'confirmed', price_cents, false, 'cash'
      FROM event_options WHERE event_id = $1 AND label = 'Limited'`, [id, provider.providerId, player.playerId, player.userId])
    const input = { what: ['camp' as const] }
    const check = async (cents: number) => {
      const list = await search('find.events', { kind: 'camp' })
      expect(list.map((e) => [e.id, e.priceFromCents])).toEqual([[id, cents]])
      expect((await search('find.search', { ...input, ...price(cents) })).sessions.map((s) => [s.eventId, s.amountCents])).toEqual([[id, cents]])
      expect((await search('find.search', { ...input, minPriceCents: cents + 1 })).sessions).toEqual([])
      expect((await search('find.search', { ...input, maxPriceCents: cents - 1 })).sessions).toEqual([])
    }
    await check(8000)
    vi.setSystemTime(new Date('2026-03-02T20:00:00.000Z'))
    await check(9000)
    vi.setSystemTime(new Date(NOW))
    await db.query(`UPDATE event_days SET status = 'cancelled' WHERE event_id = $1 AND date = $2`, [id, day(4)])
    await check(4000)
    await db.query(`UPDATE event_registrations SET status = 'withdrawn' WHERE id = 'erg_range_full'`)
    await check(500)
  })

  it('keeps price-filtered event audience, guardian, host ownership and block checks', async () => {
    const provider = await coach()
    const blocked = await coach('Other Coach')
    await verifySafety(provider)
    const parent = await makeUser('Range Guardian')
    const child = await as(parent)('family.addJunior', { displayName: 'Range Junior', birthDate: '2016-08-01', guardianConsent: true, level: { tier: 'green_ball' } })
    const options = [{ label: 'Whole camp', priceCents: 1000 }]
    const youth = await event(provider, 'Eligible camp', { audience: 'juniors', ageMax: 10, methods: ['cash'], options })
    const adult = await event(provider, 'Adult camp', { audience: 'adults', methods: ['cash'], options })
    const hidden = await event(blocked, 'Blocked host camp', { audience: 'adults', methods: ['cash'], options })
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [blocked.userId, parent.userId])
    const input = { what: ['camp' as const], ...price(1000) }
    expect((await as(parent)('find.search', { ...input, audience: 'kids', forPlayerId: child.id })).sessions.map((s) => s.eventId)).toEqual([youth])
    expect((await as(parent)('find.search', input)).sessions.map((s) => s.eventId)).toEqual([adult])
    expect((await as(provider)('find.search', input)).sessions.map((s) => s.eventId)).toEqual([hidden])
  })

  it.each([
    [{ dateTo: day(3) }, 'dateFrom'],
    [dates(4, 3), 'dateTo'],
    [dates(0, 91), 'dateTo'],
    [{ dateFrom: '2026-02-30', dateTo: day(3) }, 'dateFrom'],
    [{ dateFrom: '0000-01-01', dateTo: '0000-01-02' }, 'dateFrom'],
    [{ timeFromMinutes: 0 }, 'timeFromMinutes'],
    [minutes(720, 719), 'timeToMinutes'],
    [minutes(-1, 0), 'timeFromMinutes'],
    [minutes(0, 1440), 'timeToMinutes'],
    [{ minPriceCents: -1 }, 'minPriceCents'],
    [{ minPriceCents: 5001, maxPriceCents: 5000 }, 'minPriceCents'],
  ])('rejects invalid bounds %j', async (input, field) => {
    await expect(search('find.search', input)).rejects.toMatchObject({ status: 400, details: { field } })
  })
})
