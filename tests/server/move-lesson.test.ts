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
    expect(reminders).toEqual([{ userId: r.sam.userId, title: expect.stringMatching(/^Reminder: Clinic is now /), body: 'Can you make it? Tap OK, or cancel free any time before it starts.' }])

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
