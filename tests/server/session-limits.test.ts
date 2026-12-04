import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function shift(sessionId: string, startedMinutesAgo: number, minutes = 60) {
  await db.query(`UPDATE sessions SET starts_at = now() - make_interval(mins => $2), ends_at = now() - make_interval(mins => $2) + make_interval(mins => $3) WHERE id = $1`,
    [sessionId, startedMinutesAgo, minutes])
}

describe('sessions that already happened (F2)', () => {
  it('a future session can be changed, cancelled and rained out', async () => {
    const coach = await makeProvider()
    const { sessionIds: [id] } = await makeSeries(coach)
    expect(await as(coach)('sessions.get', { sessionId: id })).toMatchObject({ started: false, ended: false, actions: { change: true, cancel: true, rainOut: true } })
  })

  it('in progress: no changes and no whole-day rain-out, but it can still be cancelled (rain mid-play)', async () => {
    const coach = await makeProvider()
    const { sessionIds: [id] } = await makeSeries(coach)
    await shift(id, 30)
    expect(await as(coach)('sessions.get', { sessionId: id })).toMatchObject({ started: true, ended: false, actions: { change: false, cancel: true, rainOut: false } })
    await expect(as(coach)('sessions.update', { sessionId: id, note: 'Court 4' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'session_started' } })
    const maya = await makeUser('Maya')
    await db.query(`INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)
      SELECT 'bkg_inplay', s.id, s.offering_id, s.provider_id, $2, 'Maya', $3, 'confirmed', 0 FROM sessions s WHERE s.id = $1`, [id, maya.playerId, maya.userId])
    expect(await as(coach)('sessions.cancel', { sessionId: id, reason: 'Rain' })).toMatchObject({ cancelled: 1, notified: 1 })
  })

  it('offers "Cancel the rest of today" from a started session while later sessions remain that day', async () => {
    const coach = await makeProvider()
    const { sessionIds: [first] } = await makeSeries(coach)
    const { sessionIds: [later] } = await makeSeries(coach, { title: 'Evening clinic' })
    await shift(first, 1)
    await db.query(`UPDATE sessions SET starts_at = now() + interval '1 minute', ends_at = now() + interval '61 minutes' WHERE id = $1`, [later])
    const [{ same }] = await db.query<{ same: boolean }>(
      `SELECT (s1.starts_at AT TIME ZONE pr.timezone)::date = (s2.starts_at AT TIME ZONE pr.timezone)::date AS same
       FROM sessions s1, sessions s2, providers pr WHERE s1.id = $1 AND s2.id = $2 AND pr.id = s1.provider_id`, [first, later])
    expect((await as(coach)('sessions.get', { sessionId: first })).actions).toMatchObject({ change: false, rainOut: same })
    await db.query(`UPDATE sessions SET starts_at = starts_at + interval '2 days', ends_at = ends_at + interval '2 days' WHERE id = $1`, [later])
    expect((await as(coach)('sessions.get', { sessionId: first })).actions.rainOut).toBe(false)
  })

  it('once it has ended: no change, no cancel, no rain-out', async () => {
    const coach = await makeProvider()
    const { sessionIds: [id] } = await makeSeries(coach)
    await shift(id, 90)
    expect(await as(coach)('sessions.get', { sessionId: id })).toMatchObject({ started: true, ended: true, actions: { change: false, cancel: false, rainOut: false } })
    await expect(as(coach)('sessions.cancel', { sessionId: id, reason: 'Rain' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'session_ended' } })
    await expect(as(coach)('sessions.update', { sessionId: id, capacity: 3 })).rejects.toMatchObject({ details: { reason: 'session_started' } })
  })
})

describe('price limits (F3)', () => {
  const tooHigh = (field: string, maxCents: number) => ({ code: 'bad_request', details: { reason: 'price_too_high', field, maxCents } })

  it('caps lesson rates and session prices at $1,000 per session', async () => {
    const coach = await makeProvider()
    await expect(as(coach)('provider.update', { ratePrivateCents: 959000 } as never)).rejects.toMatchObject(tooHigh('ratePrivateCents', 100_000))
    await expect(as(coach)('provider.update', { ratePrivateCents: 959000 } as never)).rejects.toThrow('That price looks too high. The most is $1,000 per session.')
    await expect(makeSeries(coach, { priceCents: 100_001, methods: ['cash'] })).rejects.toMatchObject(tooHigh('priceCents', 100_000))
    const { sessionIds: [id] } = await makeSeries(coach, { priceCents: 100_000, methods: ['cash'] })
    await expect(as(coach)('sessions.update', { sessionId: id, priceCents: 150_000 })).rejects.toMatchObject(tooHigh('priceCents', 100_000))
  })

  it('caps packages and events at $10,000', async () => {
    const coach = await makeProvider()
    await expect(as(coach)('packages.save', { name: '10 lessons', credits: 10, priceCents: 1_000_001, validDays: 365, durationMinutes: 60, kinds: ['private'], active: true } as never))
      .rejects.toMatchObject(tooHigh('priceCents', 1_000_000))
    await expect(as(coach)('packages.save', { name: '10 lessons', credits: 10, priceCents: 1_000_001, validDays: 365, durationMinutes: 60, kinds: ['private'], active: true } as never))
      .rejects.toThrow('That price looks too high. The most is $10,000.')
  })
})
