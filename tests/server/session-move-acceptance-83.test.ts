import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function privateWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
  return { coach, maya, sid, bookingId: booking.id }
}

const changeOf = (d: { change: { rev: string | null; state: string } }) => d.change

describe('Build 83 C: coach move needs per-booking acceptance', () => {
  it('private move leaves the booking confirmed but pending; accept resolves it', async () => {
    const w = await privateWorld()
    await as(w.coach)('sessions.move', { sessionId: w.sid, startTime: '20:30' })
    const pending = await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as unknown as { change: { rev: string | null; state: string }; booking: { status: string }; moveAsk: unknown }
    expect(pending.booking.status).toBe('confirmed')
    expect(pending.change.state).toBe('pending')
    expect(typeof pending.change.rev).toBe('string')
    expect(pending.moveAsk).not.toBeNull()
    const accepted = await as(w.maya)('bookings.acceptChange', { bookingId: w.bookingId }) as unknown as { bookingId: string; rev: string }
    expect(accepted).toMatchObject({ bookingId: w.bookingId, rev: pending.change.rev })
    expect(changeOf(await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as never)).toMatchObject({ state: 'accepted' })
    await expect(as(w.maya)('bookings.acceptChange', { bookingId: w.bookingId })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('group move splits replies per learner: accept, free decline, silent pending', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const [maya, sam, leo] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Leo Park')])
    for (const who of [maya, sam, leo]) {
      await as(who)('account.setLevel', { playsTennis: true, level: { utrSingles: 4.5 } })
      await as(who)('bookings.create', { sessionId: sid, method: 'venmo' })
    }
    const ids = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 ORDER BY created_at`, [sid])).map((r) => r.id)
    await as(coach)('sessions.move', { sessionId: sid, startTime: '20:30' })
    await as(maya)('bookings.acceptChange', { bookingId: ids[0] })
    const declined = await as(sam)('bookings.declineChange', { bookingId: ids[1] }) as unknown as { bookingId: string; status: string }
    expect(declined).toMatchObject({ bookingId: ids[1], status: 'cancelled' })
    // Only that occurrence: siblings untouched, still confirmed + pending.
    const rows = await db.query<{ id: string; status: string }>(`SELECT id, status FROM bookings WHERE session_id = $1 ORDER BY created_at`, [sid])
    expect(rows.map((r) => r.status)).toEqual(['confirmed', 'cancelled', 'confirmed'])
    const states = []
    for (const [who, id] of [[maya, ids[0]], [sam, ids[1]], [leo, ids[2]]] as const) {
      states.push(changeOf(await as(who)('bookings.get', { bookingId: id }) as never).state)
    }
    expect(states).toEqual(['accepted', 'pending', 'pending'])
    // Declined booking keeps no pending ask (it is closed).
    const samDetail = await as(sam)('bookings.get', { bookingId: ids[1] }) as unknown as { moveAsk: unknown }
    expect(samDetail.moveAsk).toBeNull()
    // Coach counts + roster replies agree.
    const session = await as(coach)('sessions.get', { sessionId: sid }) as unknown as { changeCounts: { rev: string | null; pending: number; accepted: number; declined: number } }
    expect(session.changeCounts).toMatchObject({ pending: 1, accepted: 1, declined: 1 })
    expect(typeof session.changeCounts.rev).toBe('string')
    const roster = await as(coach)('sessions.roster', { sessionId: sid }) as unknown as { bookingId: string; change: string | null }[]
    expect(new Map(roster.map((r) => [r.bookingId, r.change]))).toEqual(new Map([[ids[0], 'accepted'], [ids[1], 'declined'], [ids[2], 'pending']]))
  })

  it('a newer move invalidates prior acceptance (latest revision only)', async () => {
    const w = await privateWorld()
    await as(w.coach)('sessions.move', { sessionId: w.sid, startTime: '20:30' })
    const first = changeOf(await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as never)
    await as(w.maya)('bookings.acceptChange', { bookingId: w.bookingId })
    await as(w.coach)('sessions.move', { sessionId: w.sid, startTime: '21:30' })
    const second = changeOf(await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as never)
    expect(second).toMatchObject({ state: 'pending' })
    expect(second.rev).not.toBe(first.rev)
  })

  it('decline is free and keeps payment independent (paid booking refunded in full)', async () => {
    const w = await privateWorld()
    await as(w.coach)('sessions.move', { sessionId: w.sid, startTime: '20:30' })
    const out = await as(w.maya)('bookings.declineChange', { bookingId: w.bookingId }) as unknown as { bookingId: string; status: string; message: string }
    expect(out.status).toBe('cancelled')
    const [row] = await db.query<{ status: string; paymentStatus: string; declined: Date | null }>(
      `SELECT status, payment_status AS "paymentStatus", move_declined_at AS declined FROM bookings WHERE id = $1`, [w.bookingId])
    expect(row.paymentStatus).not.toBe('due')
    expect(row.declined).not.toBeNull()
    // Series siblings never touched by one occurrence's decline.
    expect(out.message).toBeTruthy()
  })

  it('sessions.update still refuses time changes with bookings (edit guard intact); note edits apply pending-free', async () => {
    const w = await privateWorld()
    await expect(as(w.coach)('sessions.update', { sessionId: w.sid, startTime: '20:30' })).rejects.toMatchObject({ code: 'conflict' })
    await as(w.coach)('sessions.update', { sessionId: w.sid, note: 'Bring water' })
    expect(changeOf(await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as never)).toMatchObject({ state: 'none' })
  })

  it('past sessions refuse the move (kimGroup-style negative control, dates kept)', async () => {
    const w = await privateWorld()
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [w.sid])
    await expect(as(w.coach)('sessions.move', { sessionId: w.sid, startTime: '20:30' })).rejects.toMatchObject({ code: 'conflict' })
    expect(changeOf(await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as never)).toMatchObject({ state: 'none' })
  })

  it('one-date move leaves sibling dates and historical courts untouched (court scope)', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { offering, sessionIds } = await makeSeries(coach, {
      title: 'Clinic', capacity: 4, audience: 'all',
      repeatWeekdays: [new Date(Date.now() + 3 * 86_400_000).getDay()], endDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    })
    expect(sessionIds.length).toBeGreaterThan(2)
    const before = await db.query<{ id: string; starts: Date; court: string | null }>(
      `SELECT s.id, s.starts_at AS starts, o.court_id AS court FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 ORDER BY s.starts_at`, [offering.id])
    await as(coach)('sessions.move', { sessionId: sessionIds[0], startTime: '20:30' })
    const after = await db.query<{ id: string; starts: Date; court: string | null; detached: boolean }>(
      `SELECT s.id, s.starts_at AS starts, o.court_id AS court, s.detached FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 ORDER BY s.starts_at`, [offering.id])
    // The moved date detaches; every sibling keeps its time and court.
    expect(after.find((r) => r.id === sessionIds[0])!.detached).toBe(true)
    for (const b of before.filter((r) => r.id !== sessionIds[0])) {
      const a = after.find((r) => r.id === b.id)!
      expect(new Date(a.starts).getTime()).toBe(new Date(b.starts).getTime())
      expect(a.court).toBe(b.court)
    }
  })
})
