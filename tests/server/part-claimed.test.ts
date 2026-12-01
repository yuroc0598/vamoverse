import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { processingFeeCents } from '@/lib/fees'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function partlyClaimed() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
  await db.query(`UPDATE bookings SET sent_cents = 2000 WHERE id = $1`, [booking.id])
  return { coach, maya, bookingId: booking.id }
}

const line = async (maya: Parameters<typeof as>[0], bookingId: string) => (await as(maya)('payments.toPay', {}))?.items.find((i) => i.bookingId === bookingId)

describe('owed = total − paid − claimed but not yet confirmed', () => {
  it('To pay, the page and the card all use what is left after the claim; the card leaves the claim waiting', async () => {
    const { maya, bookingId } = await partlyClaimed()
    expect((await line(maya, bookingId))!.amountCents).toBe(4000)
    const page = await as(maya)('bookings.get', { bookingId })
    expect(page.balanceDueCents).toBe(4000)
    expect(page.payByCard).toEqual({ amountCents: 4000, processingFeeCents: processingFeeCents(4000), totalCents: 4000 + processingFeeCents(4000) })
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    expect(await db.query(`SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1 AND status = 'pending'`, [bookingId])).toEqual([{ a: 4000, f: processingFeeCents(4000) }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s, balance_due_cents AS b, sent_cents AS c FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'due', b: 2000, c: 2000 }])
    expect(await line(maya, bookingId)).toBeUndefined()
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
  })

  it('if the coach says Not yet, the claimed part is owed again', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.notReceived', { bookingId })
    expect((await line(maya, bookingId))!.amountCents).toBe(2000)
    expect((await as(maya)('bookings.get', { bookingId })).payByCard?.amountCents).toBe(2000)
  })

  it('if the coach says Got it, nothing is owed', async () => {
    const { coach, maya, bookingId } = await partlyClaimed()
    await payCheckout((await as(maya)('bookings.payBalance', { bookingId })).checkoutUrl)
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    expect(await line(maya, bookingId)).toBeUndefined()
  })
})

describe('the same rule for a camp', () => {
  it('a camp balance charges what is left after the claim and keeps the claim waiting', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'adults', methods: ['venmo', 'card'], capacity: 10,
      schedule: { startDate: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10), endDate: new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', entries: [{ playerId: maya.playerId, optionId }] })
    const registrationId = signed.registrations[0].id
    await as(maya)('events.markSent', { registrationId, method: 'venmo' })
    await db.query(`UPDATE event_registrations SET sent_cents = 10000 WHERE id = $1`, [registrationId])
    const { checkoutUrl } = await as(maya)('events.payBalance', { registrationId })
    expect(await db.query(`SELECT amount_cents AS a FROM payments WHERE registration_id = $1 AND status = 'pending'`, [registrationId])).toEqual([{ a: 20000 }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s, balance_due_cents AS b, sent_cents AS c FROM event_registrations WHERE id = $1`, [registrationId])).toEqual([{ s: 'due', b: 10000, c: 10000 }])
    await as(coach)('events.notReceived', { registrationId })
    expect((await as(maya)('payments.toPay', {}))!.items[0].amountCents).toBe(10000)
  })
})
