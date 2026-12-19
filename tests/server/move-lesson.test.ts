import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { remindMoved } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

async function bookedLesson() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, methods: ['card', 'cash'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5), startTime: '17:00', repeatWeekdays: null })
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Park')])
  await payCheckout((await as(maya)('bookings.create', { sessionId, method: 'card' })).checkoutUrl)
  const samBooking = await as(sam)('bookings.create', { sessionId, method: 'cash' })
  const mayaBooking = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE booked_by_user_id = $1`, [maya.userId]))[0]
  return { coach, sessionId, maya, sam, mayaBookingId: mayaBooking.id, samBookingId: samBooking.booking.id }
}

const moved = (userId: string) => db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [userId])

describe('moving one lesson, with a preview', () => {
  it('asks for the preview first, says who is told and who paid by card, then moves and tells everyone', async () => {
    const r = await bookedLesson()
    await expect(as(r.coach)('sessions.update', { sessionId: r.sessionId, startTime: '18:00' }))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'move_needed', preview: 'session', id: r.sessionId } })
    await as(r.coach)('sessions.update', { sessionId: r.sessionId, note: 'Bring water' })
    const preview = await as(r.coach)('sessions.movePreview', { sessionId: r.sessionId, startTime: '18:00' })
    expect(preview).toEqual({
      affected: [{ bookingId: r.mayaBookingId, name: 'Maya Chen' }, { bookingId: r.samBookingId, name: 'Sam Park' }],
      paidByCard: ['Maya Chen'], changeText: expect.stringMatching(/^[A-Z][a-z]{2} 5 PM → 6 PM$/),
      text: expect.stringMatching(/^[A-Z][a-z]{2} 5 PM → 6 PM\. Maya Chen and Sam Park will be told\. They can cancel free until it starts\. Maya Chen paid by card\. They get a full refund only if they cancel\.$/),
    })
    expect(await moved(r.maya.userId)).toHaveLength(0)
    const done = await as(r.coach)('sessions.move', { sessionId: r.sessionId, startTime: '18:00' })
    expect(done).toMatchObject({ moved: true, notified: 2 })
    expect(await moved(r.maya.userId)).toHaveLength(1)
    expect(await moved(r.sam.userId)).toHaveLength(1)
    expect(await db.query(`SELECT moved_by_coach AS m, moved_at IS NOT NULL AS at FROM bookings WHERE session_id = $1`, [r.sessionId])).toEqual([{ m: true, at: true }, { m: true, at: true }])
  })

  it('“OK” clears the question; no answer gets one reminder a day before, and only if the move came earlier than that', async () => {
    const r = await bookedLesson()
    await as(r.coach)('sessions.move', { sessionId: r.sessionId, startTime: '18:00' })
    await expect(as(r.coach)('bookings.moveAnswer', { bookingId: r.mayaBookingId, answer: 'ok' })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await as(r.maya)('bookings.moveAnswer', { bookingId: r.mayaBookingId, answer: 'ok' })).toEqual({ ok: true, message: 'Thanks. See you then.' })
    await expect(as(r.maya)('bookings.moveAnswer', { bookingId: r.mayaBookingId, answer: 'ok' })).rejects.toMatchObject({ details: { reason: 'nothing_to_answer' } })
    expect(await remindMoved(db)).toBe(0)
    await db.query(`UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1`, [r.sessionId])
    await db.query(`UPDATE bookings SET moved_at = now() - interval '3 days' WHERE session_id = $1`, [r.sessionId])
    expect(await remindMoved(db)).toBe(1)
    expect(await remindMoved(db)).toBe(0)
    const reminders = await db.query<{ userId: string; title: string; body: string }>(`SELECT user_id AS "userId", title, body FROM notifications WHERE kind = 'session.move_reminder'`)
    expect(reminders).toEqual([{ userId: r.sam.userId, title: expect.stringMatching(/^Reminder: Clinic is now /), body: 'Tap OK, or cancel free any time before it starts.' }])

    const late = await bookedLesson()
    await db.query(`UPDATE sessions SET starts_at = now() + interval '30 hours', ends_at = now() + interval '31 hours' WHERE id = $1`, [late.sessionId])
    await as(late.coach)('sessions.move', { sessionId: late.sessionId, durationMinutes: 90 })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1`, [late.sessionId])
    expect(await remindMoved(db)).toBe(0)
  })
})

describe('the change line in a move preview', () => {
  it('shows only the times on the same day, and the dates when the day changes', async () => {
    const { changeText } = await import('@/server/modules/schedule/move-preview')
    const tz = 'America/Los_Angeles'
    expect(changeText(new Date('2026-12-05T18:30:00Z'), new Date('2026-12-05T19:30:00Z'), tz)).toBe('Sat 10:30 AM → 11:30 AM')
    expect(changeText(new Date('2026-12-05T18:30:00Z'), new Date('2026-12-12T18:30:00Z'), tz)).toBe('Sat, Dec 5 10:30 AM → Sat, Dec 12 10:30 AM')
  })
})

describe('“Pick another time” only when free (76-7)', () => {
  async function overlapWorld() {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await db.query(`UPDATE providers SET cancel_window_hours = 1 WHERE id = $1`, [coach.providerId])
    const mk = (date: string) => makeSeries(coach, { title: 'Clinic', kind: 'private', capacity: 1, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: date })
    const aid = (await mk(daysFromToday(4))).sessionIds[0] as string
    const bid = (await mk(daysFromToday(5))).sessionIds[0] as string
    const cid = (await mk(daysFromToday(6))).sessionIds[0] as string
    // Change 11: same class identity — all three dates belong to one offering.
    await db.query(`UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = ANY($2)`, [aid, [bid, cid]])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1`, [aid])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '23 hours', ends_at = now() + interval '24 hours' WHERE id = $1`, [bid])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '30 hours', ends_at = now() + interval '31 hours' WHERE id = $1`, [cid])
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Park')
    const { booking } = await as(maya)('bookings.create', { sessionId: aid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [booking.id])
    const sb = await as(sam)('bookings.create', { sessionId: bid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [sb.booking.id])
    return { coach, maya, bookingId: booking.id, aid, bid, cid }
  }

  it('moveTargets drops the coach-busy time but keeps the free one', async () => {
    const { maya, bookingId, bid, cid } = await overlapWorld()
    const t = await as(maya)('bookings.moveTargets', { bookingId }) as unknown as { allowed: boolean; times: { sessionId: string }[] }
    expect(t.allowed).toBe(true)
    expect(t.times.map((x) => x.sessionId)).not.toContain(bid)
    expect(t.times.map((x) => x.sessionId)).toContain(cid)
  })

  it('moveToTime at the coach-busy time fails, at the free time lands', async () => {
    const { maya, bookingId, bid, cid } = await overlapWorld()
    await expect(as(maya)('bookings.move', { bookingId, sessionId: bid })).rejects.toMatchObject({ details: { reason: 'time_unavailable' } })
    const done = await as(maya)('bookings.move', { bookingId, sessionId: cid }) as unknown as { message: string }
    expect(done.message).toBeTruthy()
    const [row] = await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [bookingId])
    expect(row.id).toBe(cid)
  })

  it('coach time off drops the overlapping time', async () => {
    const { coach, maya, bookingId, cid } = await overlapWorld()
    await db.query(`INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) VALUES ('blk_767', $1, now() + interval '29 hours', now() + interval '32 hours', false, NULL)`, [coach.providerId])
    const t = await as(maya)('bookings.moveTargets', { bookingId }) as unknown as { allowed: boolean; times: { sessionId: string }[] }
    expect(t.allowed).toBe(true)
    expect(t.times.map((x) => x.sessionId)).not.toContain(cid)
  })
})
