import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

// Mon Nov 30 2026, 4:25 PM PT — the calendar fixture business clock.
const FIXTURE_NOW = '2026-12-01T00:25:00.000Z'

function stubFixtureClock() {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', FIXTURE_NOW)
}

const y = new Date().getUTCFullYear()

async function coachWithVenmo(name = 'Alex Rivera') {
  const coach = await makeProvider(name, { coaching: true })
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: `${name.split(' ')[0].toLowerCase()}-tennis` })
  return coach
}

async function parent(coach: ProviderActor, name = 'Dave Kim') {
  const dave = await makeUser(name)
  const kid = (await as(dave)('family.addJunior', {
    displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true,
    level: { tier: 'green_ball' as const },
  })).id as string
  return { dave, kid, coach }
}

async function lesson(coach: ProviderActor, over: Record<string, unknown> = {}) {
  const r = await makeSeries(coach, { title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: daysFromToday(4), ...over })
  return (r.sessionIds as string[])[0]
}

const startsAt = async (sessionId: string) => new Date((await db.query<{ at: Date }>(`SELECT starts_at AS at FROM sessions WHERE id = $1`, [sessionId]))[0].at)

const row = async (coach: ProviderActor, playerId: string, booked = false) =>
  (await as(coach)('clients.list', { includeArchived: true, ...(booked ? { booked: true } : {}) })).find((c) => c.playerId === playerId)

describe('roster booked filter + lastEndedAt', () => {
  it('lastEndedAt is the most recent ended confirmed lesson even when never attended', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const future = await lesson(coach, { startDate: daysFromToday(3), startTime: '08:00' })
    const past = await lesson(coach, { startDate: daysFromToday(6) })
    await as(dave)('bookings.create', { sessionId: future, playerIds: [kid], method: 'venmo' })
    const pb = await as(dave)('bookings.create', { sessionId: past, playerIds: [kid], method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = $2 WHERE id = $1`, [past, addDays(new Date().toISOString().slice(0, 10), -5)])
    const r = await row(coach, kid, true)
    expect(r, 'listed under booked:true').toBeDefined()
    expect(new Date(r!.nextSessionAt!).getTime()).toBe((await startsAt(future)).getTime())
    expect(new Date(r!.lastEndedAt!).getTime()).toBe((await startsAt(past)).getTime())
    expect(r!.lastSessionAt).toBeNull()
    expect(pb.booking.status).toBe('confirmed')
  })

  it('a cancelled past booking does not count for Last (membership keeps ever-booked clients)', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo(), 'Eve Cancel')
    const s = await lesson(coach, { startDate: daysFromToday(6) })
    const made = await as(dave)('bookings.create', { sessionId: s, playerIds: [kid], method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = $2 WHERE id = $1`, [s, addDays(new Date().toISOString().slice(0, 10), -4)])
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [made.booking.id])
    const unfiltered = await row(coach, kid)
    expect(unfiltered, 'client row exists unfiltered').toBeDefined()
    expect(unfiltered!.lastEndedAt).toBeNull()
  })

  it('a pending-only (requested) client is absent from All', async () => {
    const coach = await coachWithVenmo()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { levelSystem: 'ntrp', levelMin: 3.5, levelMax: 4.5 })
    const adult = await makeUser('Rae Pending')
    const placed = await as(adult)('bookings.create', { sessionId })
    expect(placed.booking.status).toBe('requested')
    const clientRows = await db.query(`SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2`, [coach.providerId, adult.playerId])
    expect(clientRows.length, 'requested booking creates the client row').toBe(1)
    expect(await row(coach, adult.playerId, true), 'absent from booked:true').toBeUndefined()
  })
})

describe('roster Next/Last follow the business clock, not the wall clock', () => {
  // Nov 25 6PM PT, Dec 9 6PM PT, Dec 10 6PM PT as UTC instants.
  const NOV25 = '2026-11-26T02:00:00.000Z'
  const DEC9 = '2026-12-10T02:00:00.000Z'
  const DEC10 = '2026-12-11T02:00:00.000Z'

  it('Ken analog: Next Wed Dec 9, Last Nov 25 under the Nov 30 fixture clock', async () => {
    stubFixtureClock()
    const { dave, kid, coach } = await parent(await coachWithVenmo('Ken Coach'))
    const nextId = await lesson(coach, { startDate: inDays(6) })
    const lastId = await lesson(coach, { startDate: inDays(7) })
    await as(dave)('bookings.create', { sessionId: nextId, playerIds: [kid], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: lastId, playerIds: [kid], method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [nextId, DEC9])
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [lastId, NOV25])
    const r = await row(coach, kid, true)
    expect(r, 'listed under booked:true').toBeDefined()
    expect(new Date(r!.nextSessionAt!).toISOString()).toBe(DEC9)
    expect(new Date(r!.lastEndedAt!).toISOString()).toBe(NOV25)
    expect(r!.upcoming).toBe(1)
  })

  it('Quinn analog: future-only booking gives Next Dec 10 and no Last', async () => {
    stubFixtureClock()
    const { dave, kid, coach } = await parent(await coachWithVenmo('Quinn Coach'))
    const nextId = await lesson(coach, { startDate: inDays(6) })
    await as(dave)('bookings.create', { sessionId: nextId, playerIds: [kid], method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [nextId, DEC10])
    const r = await row(coach, kid, true)
    expect(r, 'listed under booked:true').toBeDefined()
    expect(new Date(r!.nextSessionAt!).toISOString()).toBe(DEC10)
    expect(r!.lastEndedAt).toBeNull()
  })
})
