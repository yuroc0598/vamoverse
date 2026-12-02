import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import * as registrations from '@/server/modules/events/registrations'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const day = daysFromToday(5)

async function rainyDay() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const card = await makeSeries(coach, { title: 'Morning Clinic', capacity: 4, methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: day, startTime: '09:00' })
  const venmo = await makeSeries(coach, { title: 'Evening Clinic', capacity: 4, methods: ['venmo'], priceCents: 3000, startDate: day, startTime: '18:00' })
  const other = await makeSeries(coach, { title: 'Next Day Clinic', capacity: 4, startDate: daysFromToday(6), startTime: '09:00' })
  const [maya, sam, lee, dave] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Park'), makeUser('Lee Wong'), makeUser('Dave Kim')])
  for (const p of [maya, sam]) await payCheckout((await as(p)('bookings.create', { sessionId: card.sessionIds[0], method: 'card' })).checkoutUrl)
  const leeBooking = await as(lee)('bookings.create', { sessionId: venmo.sessionIds[0], method: 'venmo' })
  await as(lee)('bookings.markSent', { bookingId: leeBooking.booking.id, method: 'venmo' })
  const made = await as(coach)('events.create', {
    title: 'Winter Camp', audience: 'adults', methods: ['card'], capacity: 10,
    schedule: { startDate: daysFromToday(4), endDate: daysFromToday(6), startTime: '12:00', endTime: '15:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
  const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'card', entries: [{ playerId: dave.playerId, optionId }] })
  await payCheckout(signed.checkoutUrl)
  return { coach, card, venmo, other, eventId: made.event.id, maya, lee, dave }
}

describe('cancel this day (rain)', () => {
  it('previews in plain words, then cancels lessons and the camp day together while the rest of the camp goes on', async () => {
    const r = await rainyDay()
    const preview = await as(r.coach)('day.cancelPreview', { date: day })
    expect(preview).toMatchObject({
      lessons: 2, campDays: 1, told: 4, names: ['Maya Chen', 'Sam Park', 'Dave Kim', 'Lee Wong'],
      cardRefunds: { count: 3 }, directRefunds: [{ name: 'Lee Wong', method: 'venmo', amountText: '$30' }],
      text: '4 families will be told. 3 families who paid by card get their money back. You’ll refund 1 family who paid by Venmo yourself.',
    })
    expect(preview.items.map((i) => i.text)).toEqual(['Morning Clinic 9:00 AM · Maya, Sam', 'Winter Camp 12:00 PM · Dave', 'Evening Clinic 6:00 PM · Lee'])
    expect(await db.query(`SELECT status FROM sessions WHERE id = ANY($1)`, [[r.card.sessionIds[0], r.venmo.sessionIds[0]]])).toEqual([{ status: 'scheduled' }, { status: 'scheduled' }])
    expect(await db.query(`SELECT 1 FROM notifications WHERE kind IN ('session.cancelled','event.day_cancelled')`)).toEqual([])

    const done = await as(r.coach)('day.cancel', { date: day, reason: 'Rain' })
    expect(done).toEqual({ lessons: 2, campDays: 1, notified: 4, message: 'Cancelled 2 lessons and 1 camp day. 4 families were told.' })
    expect(await db.query(`SELECT status FROM sessions WHERE id = ANY($1) ORDER BY starts_at`, [[r.card.sessionIds[0], r.venmo.sessionIds[0], r.other.sessionIds[0]]]))
      .toEqual([{ status: 'cancelled' }, { status: 'cancelled' }, { status: 'scheduled' }])
    expect(await db.query(`SELECT date::text AS date, status FROM event_days WHERE event_id = $1 ORDER BY date`, [r.eventId]))
      .toEqual([{ date: daysFromToday(4), status: 'scheduled' }, { date: day, status: 'cancelled' }, { date: daysFromToday(6), status: 'scheduled' }])
    expect(await db.query(`SELECT status FROM events WHERE id = $1`, [r.eventId])).toEqual([{ status: 'published' }])
    expect(await db.query(`SELECT refund_requested_cents AS r FROM payments WHERE booking_id IS NOT NULL AND paid_at IS NOT NULL ORDER BY r`)).toEqual([{ r: 4000 }, { r: 4000 }])
    expect(await db.query(`SELECT refund_requested_cents AS r FROM payments WHERE registration_id IS NOT NULL AND paid_at IS NOT NULL`)).toEqual([{ r: 10000 }])
    expect(await db.query(`SELECT method, back_cents AS cents FROM claim_checks`)).toEqual([{ method: 'venmo', cents: 3000 }])
    expect(await db.query(`SELECT user_id FROM notifications WHERE kind IN ('session.cancelled','event.day_cancelled') ORDER BY user_id`)).toHaveLength(4)
    await expect(as(r.coach)('day.cancel', { date: day })).rejects.toMatchObject({ details: { reason: 'nothing_to_cancel' } })
  })

  it('is all or nothing: if any part fails, nothing is cancelled and no one is told', async () => {
    const r = await rainyDay()
    vi.spyOn(registrations, 'cancelEventDay').mockRejectedValue(new Error('boom'))
    await expect(as(r.coach)('day.cancel', { date: day })).rejects.toThrow('boom')
    expect(await db.query(`SELECT status FROM sessions WHERE id = ANY($1)`, [[r.card.sessionIds[0], r.venmo.sessionIds[0]]])).toEqual([{ status: 'scheduled' }, { status: 'scheduled' }])
    expect(await db.query(`SELECT 1 FROM notifications WHERE kind = 'session.cancelled'`)).toEqual([])
    expect(await db.query(`SELECT 1 FROM payments WHERE refund_requested_cents > 0`)).toEqual([])
  })

  it('only cancels camp days of camps you created', async () => {
    const r = await rainyDay()
    const cohost = await makeProvider('Jo Lee')
    const jo = (await db.query<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [cohost.userId]))[0]
    await as(r.coach)('events.inviteHost', { eventId: r.eventId, email: jo.email })
    await as(cohost)('events.respondHost', { eventId: r.eventId, accept: true })
    await expect(as(cohost)('day.cancelPreview', { date: day })).rejects.toMatchObject({ details: { reason: 'nothing_to_cancel' } })
  })
})
