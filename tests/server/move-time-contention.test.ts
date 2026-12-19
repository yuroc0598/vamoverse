import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import type { Db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { moveToTime } from '@/server/modules/bookings/move-time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  // Change 11: private 1:1 dates (family group moves are coach-only now).
  const clinic = async (day: number, title: string) => (await makeSeries(coach, { title, kind: 'private', capacity: 1, methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(day), startTime: '09:00', repeatWeekdays: null })).sessionIds[0]
  const [a, b, c] = [await clinic(5, 'A clinic'), await clinic(6, 'B clinic'), await clinic(7, 'C clinic')]
  // Change 11: same class identity — all three dates belong to one offering.
  await db.query(`UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = ANY($2)`, [a, [b, c]])
  const maya = await makeUser('Maya Chen')
  const bookingId = (await as(maya)('bookings.create', { sessionId: a, method: 'venmo' })).booking.id
  return { coach, maya, a, b, c, bookingId }
}

const BOOKING_READ = /^SELECT [\s\S]* FROM bookings b WHERE b\.id = \$1$/

function winnerLandsAfterFirstRead(t: Db, bookingId: string, winnerTarget: string): Db {
  let injected = false
  return {
    query: (async (text: string, params?: unknown[]) => {
      const rows = await t.query(text, params as never)
      if (!injected && BOOKING_READ.test(text) && params?.[0] === bookingId) {
        injected = true
        await t.query(`UPDATE bookings SET session_id = $2, offering_id = (SELECT offering_id FROM sessions WHERE id = $2), updated_at = now() WHERE id = $1`, [bookingId, winnerTarget])
      }
      return rows
    }) as Db['query'],
  }
}

const seats = async (s: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'`, [s]))[0].n
const sessionOf = async (id: string) => (await db.query<{ session_id: string }>(`SELECT session_id FROM bookings WHERE id = $1`, [id]))[0].session_id
const movedNotices = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'booking.moved_by_player'`))[0].n

describe('two overlapping moves of the same booking', () => {
  it('the loser, whose request began before the winner committed, gets the existing time_unavailable conflict, not a 500; its transaction writes nothing (the simulated winner shares the transaction, so it rolls back with it; the committed winner is pinned on real PostgreSQL)', async () => {
    const { bookingId, a, b, c } = await world()
    await expect(tx((t) => moveToTime(winnerLandsAfterFirstRead(t, bookingId, b), bookingId, c))).rejects.toMatchObject({ code: 'conflict', details: { reason: 'time_unavailable' } })
    expect(await sessionOf(bookingId)).toBe(a)
    expect([await seats(a), await seats(b), await seats(c)]).toEqual([1, 0, 0])
    expect(await movedNotices()).toBe(0)
  })

  it('the loser’s message is the existing one and it does not move the booking a second time from its new place', async () => {
    const { bookingId, a, b, c } = await world()
    const err = await tx((t) => moveToTime(winnerLandsAfterFirstRead(t, bookingId, b), bookingId, c)).catch((e) => e)
    expect(err.message).toBe('That time isn’t open any more. Pick another one.')
    expect(await sessionOf(bookingId)).toBe(a)
  })

  it('a second request for the same target after the winner landed there is the existing already-there answer: no second move, notice or seat change', async () => {
    const { bookingId, a, b, c } = await world()
    const done = await tx((t) => moveToTime(winnerLandsAfterFirstRead(t, bookingId, b), bookingId, b))
    expect(done.message).toBe('You’re already booked at that time.')
    expect(done.booking.sessionId).toBe(b)
    expect([await seats(a), await seats(b), await seats(c)]).toEqual([0, 1, 0])
    expect(await movedNotices()).toBe(0)
  })

  it('a move back to the session the request started in, after a winner moved the booking away, is a conflict too', async () => {
    const { bookingId, a, b } = await world()
    await expect(tx((t) => moveToTime(winnerLandsAfterFirstRead(t, bookingId, b), bookingId, a))).rejects.toMatchObject({ details: { reason: 'time_unavailable' } })
    expect(await sessionOf(bookingId)).toBe(a)
  })

  it('uncontended moves keep today’s results: moved with one coach notice, and a repeat is already-there', async () => {
    const { maya, bookingId, a, b } = await world()
    const done = await as(maya)('bookings.move', { bookingId, sessionId: b })
    expect(done.message).toMatch(/^Moved to .+\. Alex has been told\.$/)
    expect([await seats(a), await seats(b)]).toEqual([0, 1])
    expect(await movedNotices()).toBe(1)
    expect((await as(maya)('bookings.move', { bookingId, sessionId: b })).message).toBe('You’re already booked at that time.')
    expect(await movedNotices()).toBe(1)
  })
})
