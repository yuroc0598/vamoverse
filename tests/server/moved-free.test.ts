import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, weekdayOf } from '@/lib/time'
import { chargeDayBefore } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { bookPayAfterPrivate, connectPayouts, makePaidSeries, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const FREE = 'Coach moved this lesson, so cancelling is free.'

async function moveThenSoon(coach: ProviderActor, sessionId: string) {
  await db.query(`UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1`, [coach.providerId])
  await as(coach)('sessions.update', { sessionId, date: daysFromToday(5), startTime: '07:00' })
  await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [sessionId])
}

const statusOf = async (bookingId: string) => (await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]))[0].status

describe('a lesson the coach moved can be cancelled free up to the start', () => {
  it('card paid at booking: full refund including the card fee', async () => {
    const { coach, sessionIds: [sessionId] } = await makePaidSeries()
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    await moveThenSoon(coach, sessionId)
    const detail = await as(maya)('bookings.get', { bookingId: booked.booking.id })
    expect(detail.cancelTerms!.summary.startsWith(FREE)).toBe(true)
    const done = await as(maya)('bookings.cancel', { bookingId: booked.booking.id })
    expect(done.summary).toBe(`${FREE} Full refund: $41.51 back to your card.`)
    expect(await statusOf(booked.booking.id)).toBe('cancelled')
    expect(await db.query(`SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [booked.booking.id])).toEqual([{ r: 4000, f: 151 }])
  })

  it('card after the lesson: no late fee is charged', async () => {
    const { coach, sessionId, maya, bookingId } = await bookPayAfterPrivate()
    await moveThenSoon(coach, sessionId)
    const done = await as(maya)('bookings.cancel', { bookingId })
    expect(done.summary).toBe(`${FREE} No charge.`)
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'late_cancel_fee'`, [bookingId])).toEqual([])
  })

  it('card charged before each lesson: a charge going through is stopped, with no late fee', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, signatureName: 'Dave Kim', consent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug, playerId: leo.id })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'at_booking', startDate: daysFromToday(4), startTime: '19:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(4))], playerId: leo.id,
    } as never)
    const accepted = await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'card' })
    await payCheckout(accepted.checkoutUrl!)
    const [first] = await db.query<{ id: string; sessionId: string }>(
      `SELECT b.id, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id])
    await moveThenSoon(coach, first.sessionId)
    await chargeDayBefore(db, [first.id])
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM bookings WHERE id = $1`, [first.id]))[0].p).toBe('charging')
    await as(dave)('bookings.cancel', { bookingId: first.id })
    expect(await statusOf(first.id)).toBe('cancelled')
    expect(await db.query(`SELECT status FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [first.id])).toEqual([{ status: 'canceled' }])
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'late_cancel_fee'`, [first.id])).toEqual([])
  })

  it('Venmo the coach got: the full amount goes on Money to send back', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, methods: ['venmo'], priceCents: 4000 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: booking.id })
    await moveThenSoon(coach, sessionId)
    await as(maya)('bookings.cancel', { bookingId: booking.id })
    expect(await statusOf(booking.id)).toBe('cancelled')
    expect(await db.query(`SELECT amount_cents AS cents FROM refunds_due WHERE booking_id = $1`, [booking.id])).toEqual([{ cents: 4000 }])
  })

  it('a court note change at the same place keeps the normal policy', async () => {
    const { coach, offering, sessionIds: [sessionId] } = await makePaidSeries({ locationName: 'Riverside Courts' })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1`, [coach.providerId])
    await as(coach)('offerings.update', { offeringId: offering.id, locationNote: 'Court 3' })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [sessionId])
    await as(maya)('bookings.cancel', { bookingId: booked.booking.id })
    expect(await statusOf(booked.booking.id)).toBe('late_cancelled')
  })

  it('a new place makes it free', async () => {
    const { coach, offering, sessionIds: [sessionId] } = await makePaidSeries({ locationName: 'Riverside Courts' })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1`, [coach.providerId])
    await as(coach)('offerings.update', { offeringId: offering.id, locationName: 'Lakeside Park' })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [sessionId])
    await as(maya)('bookings.cancel', { bookingId: booked.booking.id })
    expect(await statusOf(booked.booking.id)).toBe('cancelled')
  })
})
