import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const north = await as(coach)('courts.save', { name: 'North Courts' }) as unknown as { id: string }
  const south = await as(coach)('courts.save', { name: 'South Courts' }) as unknown as { id: string }
  return { coach, north: north.id, south: south.id }
}

describe('Build 83 C14: court-only move on booked occurrences', () => {
  it('sets a per-date court with times unchanged and pends each booking', async () => {
    const w = await world()
    const { sessionIds: [sid] } = await makeSeries(w.coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    const before = await db.query<{ starts: Date; ends: Date }>(`SELECT starts_at AS starts, ends_at AS ends FROM sessions WHERE id = $1`, [sid])
    const out = await as(w.coach)('sessions.move', { sessionId: sid, courtId: w.south }) as unknown as { moved: boolean; notified: number }
    expect(out.moved).toBe(false)
    expect(out.notified).toBe(1)
    const [row] = await db.query<{ starts: Date; ends: Date; court: string | null; offCourt: string | null; name: string | null }>(
      `SELECT s.starts_at AS starts, s.ends_at AS ends, s.court_id AS court, o.court_id AS "offCourt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sid])
    expect(new Date(row.starts).getTime()).toBe(new Date(before[0].starts).getTime())
    expect(new Date(row.ends).getTime()).toBe(new Date(before[0].ends).getTime())
    expect(row.court).toBe(w.south)
    expect(row.offCourt).toBeNull()
    const detail = await as(maya)('bookings.get', { bookingId: booking.id }) as unknown as {
      change: { rev: string | null; state: string }; moveAsk: { text: string } | null; session: { locationName: string | null } }
    expect(detail.change.state).toBe('pending')
    expect(detail.moveAsk!.text).toMatch(/South Courts/)
    expect(detail.session.locationName).toBe('South Courts')
    await as(maya)('bookings.acceptChange', { bookingId: booking.id })
    expect(((await as(maya)('bookings.get', { bookingId: booking.id })) as unknown as { change: { state: string } }).change.state).toBe('accepted')
  })

  it('keeps siblings and history on the offering court (court scope)', async () => {
    const w = await world()
    const { sessionIds } = await makeSeries(w.coach, {
      title: 'Clinic', capacity: 4, audience: 'all',
      repeatWeekdays: [new Date(Date.now() + 3 * 86_400_000).getDay()], endDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    })
    expect(sessionIds.length).toBeGreaterThan(2)
    await db.query(`UPDATE offerings SET court_id = $2 WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionIds[0], w.north])
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    // A historical (past) session keeps the offering court no matter what.
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [sessionIds[1]])
    await as(w.coach)('sessions.move', { sessionId: sessionIds[0], courtId: w.south })
    const rows = await db.query<{ id: string; court: string | null; offCourt: string | null }>(
      `SELECT s.id, s.court_id AS court, o.court_id AS "offCourt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionIds[0]])
    expect(rows.find((r) => r.id === sessionIds[0])!.court).toBe(w.south)
    for (const r of rows.filter((x) => x.id !== sessionIds[0])) expect(r.court).toBeNull()
    expect(rows.every((r) => r.offCourt === w.north)).toBe(true)
    const names = await db.query<{ id: string; name: string | null }>(
      `SELECT s.id, COALESCE(sc.name, c.name, o.location_name) AS name FROM sessions s JOIN offerings o ON o.id = s.offering_id
       LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id WHERE s.offering_id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionIds[0]])
    expect(names.find((r) => r.id === sessionIds[0])!.name).toBe('South Courts')
    expect(names.find((r) => r.id === sessionIds[1])!.name).toBe('North Courts')
  })

  it('a court change invalidates prior acceptance (no stale accepts)', async () => {
    const w = await world()
    const { sessionIds: [sid] } = await makeSeries(w.coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(w.coach)('sessions.move', { sessionId: sid, startTime: '20:30' })
    await as(maya)('bookings.acceptChange', { bookingId: booking.id })
    await as(w.coach)('sessions.move', { sessionId: sid, courtId: w.south })
    const detail = await as(maya)('bookings.get', { bookingId: booking.id }) as unknown as { change: { state: string } }
    expect(detail.change.state).toBe('pending')
  })

  it('keeps repeat protection and validates the court', async () => {
    const w = await world()
    const { sessionIds: [sid] } = await makeSeries(w.coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' })
    await expect(as(w.coach)('sessions.update', { sessionId: sid, repeat: 'every_week' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(as(w.coach)('sessions.move', { sessionId: sid, courtId: 'crt_nope' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('posts one court_changed group line per change and surfaces counts', async () => {
    const w = await world()
    const { sessionIds: [sid] } = await makeSeries(w.coach, { title: 'Clinic', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.setLevel', { playsTennis: true, level: { utrSingles: 4.5 } })
    await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' })
    const { threadId } = await as(w.coach)('messages.start', { sessionId: sid })
    await as(w.coach)('sessions.move', { sessionId: sid, courtId: w.south })
    await as(w.coach)('sessions.move', { sessionId: sid, courtId: w.north })
    const lines = await db.query<{ key: string }>(
      `SELECT event_key AS key FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'court_changed' ORDER BY created_at`, [threadId])
    expect(lines.map((l) => l.key).sort()).toEqual(
      [`court_changed:${sid}:c1`, `court_changed:${sid}:c1`, `court_changed:${sid}:c2`, `court_changed:${sid}:c2`])
    const session = await as(w.coach)('sessions.get', { sessionId: sid }) as unknown as { changeCounts: { pending: number; accepted: number; declined: number } }
    expect(session.changeCounts).toMatchObject({ pending: 1, accepted: 0, declined: 0 })
    const roster = await as(w.coach)('sessions.roster', { sessionId: sid }) as unknown as { change: string | null }[]
    expect(roster.map((r) => r.change)).toEqual(['pending'])
  })
})
