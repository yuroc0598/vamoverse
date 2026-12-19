import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function coachWithTimes() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  // Change 11: the move carriers are private 1:1 dates of ONE offering
  // (family group moves are coach-only now); the group/price decoys stay
  // separate classes and must never list.
  const solo = { kind: 'private', capacity: 1, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, repeatWeekdays: null }
  const mine = await makeSeries(coach, { ...solo, title: 'Thursday Private', startDate: daysFromToday(5), startTime: '17:00' })
  const other = await makeSeries(coach, { ...solo, title: 'Friday Private', startDate: daysFromToday(6), startTime: '18:00' })
  const other2 = await makeSeries(coach, { ...solo, title: 'Saturday Private', startDate: daysFromToday(7), startTime: '18:00' })
  const other3 = await makeSeries(coach, { ...solo, title: 'Sunday Private', startDate: daysFromToday(8), startTime: '18:00' })
  await db.query(`UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = ANY($2)`, [mine.sessionIds[0], [other.sessionIds[0], other2.sessionIds[0], other3.sessionIds[0]]])
  const pricier = await makeSeries(coach, { ...solo, title: 'Pro Private', priceCents: 5000, startDate: daysFromToday(6), startTime: '19:00' })
  const full = await makeSeries(coach, { capacity: 1, title: 'Tiny Clinic', priceCents: 4000, methods: ['card'], cardTiming: 'at_booking', repeatWeekdays: null, startDate: daysFromToday(7), startTime: '17:00' })
  const groupDecoy = await makeSeries(coach, { kind: 'group', capacity: 4, title: 'Friday Clinic', priceCents: 4000, methods: ['card', 'venmo'], cardTiming: 'at_booking', repeatWeekdays: null, startDate: daysFromToday(6), startTime: '18:00' })
  const [maya, sam, kim] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Park'), makeUser('Kim Lee')])
  await payCheckout((await as(kim)('bookings.create', { sessionId: full.sessionIds[0], method: 'card' })).checkoutUrl)
  await payCheckout((await as(maya)('bookings.create', { sessionId: mine.sessionIds[0], method: 'card' })).checkoutUrl)
  const samBooking = (await as(sam)('bookings.create', { sessionId: other3.sessionIds[0], method: 'venmo' })).booking
  const mayaBooking = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE booked_by_user_id = $1`, [maya.userId]))[0]
  return { coach, mine, other, other2, pricier, groupDecoy, maya, sam, mayaBookingId: mayaBooking.id, samBookingId: samBooking.id }
}

describe('pick another time', () => {
  it('lists only the same-offering dates at the same price', async () => {
    const r = await coachWithTimes()
    const targets = await as(r.maya)('bookings.moveTargets', { bookingId: r.mayaBookingId })
    expect(targets).toMatchObject({
      allowed: true, reason: null, deadlineText: expect.stringMatching(/^You can switch until /),
      times: [
        { sessionId: r.other.sessionIds[0], priceText: '$40', spotsText: null },
        { sessionId: r.other2.sessionIds[0], priceText: '$40', spotsText: null },
      ],
      askCoach: { label: 'Message Alex', target: { providerId: r.coach.providerId }, draft: expect.stringMatching(/^Hi Alex, I can’t make .+\. Could we find another time\?$/) },
    })
  })

  it('moves in one step: the new spot is taken, the old one freed, the card payment stays as it is, and the coach is told', async () => {
    const r = await coachWithTimes()
    const before = await db.query(`SELECT id, amount_cents, refund_requested_cents FROM payments WHERE booking_id = $1 ORDER BY id`, [r.mayaBookingId])
    const done = await as(r.maya)('bookings.move', { bookingId: r.mayaBookingId, sessionId: r.other.sessionIds[0] })
    expect(done.message).toMatch(/^Moved to .+\. Alex has been told\.$/)
    expect(await db.query(`SELECT session_id AS s, status, payment_status AS p FROM bookings WHERE id = $1`, [r.mayaBookingId])).toEqual([{ s: r.other.sessionIds[0], status: 'confirmed', p: 'paid' }])
    expect(await db.query(`SELECT id, amount_cents, refund_requested_cents FROM payments WHERE booking_id = $1 ORDER BY id`, [r.mayaBookingId])).toEqual(before)
    expect(await db.query(`SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'`, [r.mine.sessionIds[0]])).toEqual([{ n: 0 }])
    expect(await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.moved_by_player'`, [r.coach.userId])).toEqual([{ title: expect.stringMatching(/^Maya Chen moved to /) }])
    await expect(as(r.maya)('bookings.move', { bookingId: r.mayaBookingId, sessionId: r.pricier.sessionIds[0] })).rejects.toMatchObject({ details: { reason: 'wrong_class' } })
  })

  it('a Venmo payment already sent counts towards the new time', async () => {
    const r = await coachWithTimes()
    await as(r.sam)('bookings.markSent', { bookingId: r.samBookingId, method: 'venmo' })
    await as(r.sam)('bookings.move', { bookingId: r.samBookingId, sessionId: r.other.sessionIds[0] })
    expect(await db.query(`SELECT session_id AS s, sent_at IS NOT NULL AS sent, sent_method AS method FROM bookings WHERE id = $1`, [r.samBookingId]))
      .toEqual([{ s: r.other.sessionIds[0], sent: true, method: 'venmo' }])
  })

  it('after the free-cancel deadline there is no switching, only “Message Alex”', async () => {
    const r = await coachWithTimes()
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [r.mine.sessionIds[0]])
    expect(await as(r.maya)('bookings.moveTargets', { bookingId: r.mayaBookingId })).toMatchObject({
      allowed: false, times: [], reason: 'It’s too close to the lesson to switch now. Message Alex to find another time.', askCoach: { label: 'Message Alex' },
    })
    await expect(as(r.maya)('bookings.move', { bookingId: r.mayaBookingId, sessionId: r.other.sessionIds[0] })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'past_deadline' } })
    await expect(as(r.coach)('bookings.moveTargets', { bookingId: r.mayaBookingId })).rejects.toMatchObject({ code: 'forbidden' })
  })
})
