import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday, todayIn, zonedParts, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const LA = 'America/Los_Angeles'

async function openOnce() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  await db.query(`UPDATE providers SET timezone = $2 WHERE id = $1`, [coach.providerId, LA])
  const a = await as(coach)('courts.save', { name: 'Acorn Park' })
  const b = await as(coach)('courts.save', { name: 'Bushrod Courts' })
  const courts = (await db.query<{ id: string; name: string }>(`SELECT id, name FROM courts WHERE provider_id = $1 ORDER BY name`, [coach.providerId]))
  const { offering, sessionIds: [sessionId] } = await makeSeries(coach, {
    title: 'Open Mat', capacity: 4, methods: ['cash'], priceCents: 100,
    startDate: daysFromToday(3), startTime: '17:00', repeatWeekdays: null, courtId: courts.find((c) => c.name === 'Acorn Park')!.id,
  })
  void a; void b
  return { coach, offering, sessionId, courts }
}

const bookIt = (who: { userId: string }, sessionId: string, method: 'cash' = 'cash') =>
  as(who as never)('bookings.create', { sessionId, method })

describe('open-block court and repeat edits', () => {
  it('changes the court of an open block', async () => {
    const w = await openOnce()
    const target = w.courts.find((c) => c.name === 'Bushrod Courts')!
    const done = await as(w.coach)('sessions.update', { sessionId: w.sessionId, courtId: target.id })
    expect(done.courtId).toBe(target.id)
    expect(done.session.locationName).toBe('Bushrod Courts')
    expect((await db.query<{ id: string }>(`SELECT court_id AS id FROM offerings WHERE id = $1`, [w.offering.id]))[0].id).toBe(target.id)
  })

  it('allows a court-only change but refuses repeat changes once the block has bookings', async () => {
    const w = await openOnce()
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: w.sessionId, method: 'cash' }) as unknown as { booking: { id: string } }
    const before = await db.query<{ starts: Date; ends: Date }>(`SELECT starts_at AS starts, ends_at AS ends FROM sessions WHERE id = $1`, [w.sessionId])
    const target = w.courts.find((c) => c.name === 'Bushrod Courts')!
    // CTO: no bypass — the shared applySessionUpdate pends each booking with
    // a court ask (no second consent). Time/offering unchanged; per-date court.
    const done = await as(w.coach)('sessions.update', { sessionId: w.sessionId, courtId: target.id }) as unknown as {
      courtChanged: boolean; moved: boolean; session: { locationName: string } }
    expect(done.courtChanged).toBe(true)
    expect(done.moved).toBe(false)
    expect(done.session.locationName).toBe('Bushrod Courts')
    const [row] = await db.query<{ starts: Date; ends: Date; perDate: string | null; offering: string | null }>(
      `SELECT s.starts_at AS starts, s.ends_at AS ends, s.court_id AS "perDate", o.court_id AS offering FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [w.sessionId])
    expect(new Date(row.starts).getTime()).toBe(new Date(before[0].starts).getTime())
    expect(new Date(row.ends).getTime()).toBe(new Date(before[0].ends).getTime())
    expect(row.perDate).toBe(target.id)
    expect(row.offering).not.toBe(target.id)
    const detail = await as(maya)('bookings.get', { bookingId: booking.id }) as unknown as {
      change: { state: string }; moveAsk: { text: string } | null }
    expect(detail.change.state).toBe('pending')
    expect(detail.moveAsk!.text).toMatch(/Bushrod Courts/)
    expect(detail.moveAsk!.text).not.toMatch(/from /)
    await expect(as(w.coach)('sessions.update', { sessionId: w.sessionId, repeat: 'every_week' }))
      .rejects.toMatchObject({ details: { reason: 'has_bookings' } })
  })

  it('still allows ordinary edits on a booked session', async () => {
    const w = await openOnce()
    const maya = await makeUser('Maya Chen')
    await bookIt(maya, w.sessionId)
    const done = await as(w.coach)('sessions.update', { sessionId: w.sessionId, note: 'Bring water' })
    expect(done.session.note).toBe('Bring water')
  })

  it('refuses an unknown court', async () => {
    const w = await openOnce()
    await expect(as(w.coach)('sessions.update', { sessionId: w.sessionId, courtId: 'crt_nope' }))
      .rejects.toMatchObject({ code: 'not_found' })
  })

  it('switches an open block from Once to Every week', async () => {
    const w = await openOnce()
    const done = await as(w.coach)('sessions.update', { sessionId: w.sessionId, repeat: 'every_week' })
    expect(done.repeat).toBe('every_week')
    expect(done.futureSessions).toBeGreaterThan(1)
    const sessions = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [w.offering.id])
    expect(sessions.length).toBe(done.futureSessions)
    const weekday = new Date(zonedParts(new Date(sessions[0].startsAt), LA).date + 'T12:00:00Z').getUTCDay()
    for (const s of sessions) {
      expect(new Date(zonedParts(new Date(s.startsAt), LA).date + 'T12:00:00Z').getUTCDay()).toBe(weekday)
    }
    expect((await db.query<{ w: number[] }>(`SELECT repeat_weekdays AS w FROM offerings WHERE id = $1`, [w.offering.id]))[0].w).toEqual([weekday])
  })

  it('switches an open block from Every week to Once', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await db.query(`UPDATE providers SET timezone = $2 WHERE id = $1`, [coach.providerId, LA])
    const { offering, sessionIds } = await makeSeries(coach, {
      title: 'Weekly', capacity: 4, methods: ['cash'], priceCents: 100,
      startDate: daysFromToday(3), startTime: '17:00', repeatWeekdays: [0, 1, 2, 3, 4, 5, 6],
    })
    expect(sessionIds.length).toBeGreaterThan(2)
    const done = await as(coach)('sessions.update', { sessionId: sessionIds[0], repeat: 'once' })
    expect(done.repeat).toBe('once')
    expect(done.futureSessions).toBe(1)
    const rows = await db.query<{ id: string; status: string }>(`SELECT id, status FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [offering.id])
    expect(rows.find((r) => r.id === sessionIds[0])!.status).toBe('scheduled')
    expect(rows.filter((r) => r.id !== sessionIds[0]).every((r) => r.status === 'cancelled')).toBe(true)
    expect((await db.query<{ w: number[] | null }>(`SELECT repeat_weekdays AS w FROM offerings WHERE id = $1`, [offering.id]))[0].w).toBeNull()
  })

  it('refuses a repeat change when a future week has bookings', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await db.query(`UPDATE providers SET timezone = $2 WHERE id = $1`, [coach.providerId, LA])
    const { sessionIds } = await makeSeries(coach, {
      title: 'Weekly', capacity: 4, methods: ['cash'], priceCents: 100,
      startDate: daysFromToday(3), startTime: '17:00', repeatWeekdays: [0, 1, 2, 3, 4, 5, 6],
    })
    const maya = await makeUser('Maya Chen')
    await bookIt(maya, sessionIds[1])
    await expect(as(coach)('sessions.update', { sessionId: sessionIds[0], repeat: 'once' }))
      .rejects.toMatchObject({ details: { reason: 'series_has_bookings' } })
    await expect(as(coach)('sessions.removeSeries', { sessionId: sessionIds[0] }))
      .rejects.toMatchObject({ details: { reason: 'series_has_bookings' } })
  })

  it('removes every future week of an open repeating block', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await db.query(`UPDATE providers SET timezone = $2 WHERE id = $1`, [coach.providerId, LA])
    const { offering, sessionIds } = await makeSeries(coach, {
      title: 'Weekly', capacity: 4, methods: ['cash'], priceCents: 100,
      startDate: daysFromToday(3), startTime: '17:00', repeatWeekdays: [0, 1, 2, 3, 4, 5, 6],
    })
    const done = await as(coach)('sessions.removeSeries', { sessionId: sessionIds[0] })
    expect(done.offeringId).toBe(offering.id)
    expect(done.cancelledIds.length).toBe(sessionIds.length)
    expect((await db.query(`SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'`, [offering.id]))[0].n).toBe(0)
    expect((await db.query<{ w: number[] | null }>(`SELECT repeat_weekdays AS w FROM offerings WHERE id = $1`, [offering.id]))[0].w).toBeNull()
  })

  it('refuses removeSeries on a block that already started or has bookings', async () => {
    const w = await openOnce()
    await db.query(`UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1`, [w.sessionId])
    await expect(as(w.coach)('sessions.removeSeries', { sessionId: w.sessionId }))
      .rejects.toMatchObject({ details: { reason: 'session_started' } })
    const w2 = await openOnce()
    const maya = await makeUser('Maya Chen')
    await bookIt(maya, w2.sessionId)
    await expect(as(w2.coach)('sessions.removeSeries', { sessionId: w2.sessionId }))
      .rejects.toMatchObject({ details: { reason: 'has_bookings' } })
  })
})

const LA_CLOCK = 'America/Los_Angeles'
const BIZ_TODAY = addDays(todayIn(LA_CLOCK), -8)
const FIXTURE_NOW = zonedToUtc(BIZ_TODAY, '16:25', LA_CLOCK).toISOString().replace(/\.\d{3}Z$/, 'Z')

function fixtureClock(now: string) {
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, undefined)
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', now)
}

describe('open-block edits under the business clock', () => {
  it('judges started vs future by the business clock, not the wall clock', async () => {
    const w = await openOnce()
    const target = w.courts.find((c) => c.name === 'Bushrod Courts')!
    fixtureClock(FIXTURE_NOW)
    const done = await as(w.coach)('sessions.update', { sessionId: w.sessionId, courtId: target.id })
    expect(done.courtId).toBe(target.id)
    const startsAt = (await db.query<{ s: Date }>(`SELECT starts_at AS s FROM sessions WHERE id = $1`, [w.sessionId]))[0].s
    fixtureClock(new Date(startsAt.getTime() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z'))
    await expect(as(w.coach)('sessions.update', { sessionId: w.sessionId, courtId: target.id }))
      .rejects.toMatchObject({ details: { reason: 'session_started' } })
  })
})
