import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { processingFeeCents } from '@/lib/fees'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function claimed(sentCents: number | null = 2000) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
  if (sentCents !== null) await db.query(`UPDATE bookings SET sent_cents = $2 WHERE id = $1`, [booking.id, sentCents])
  return { coach, maya, sessionId, bookingId: booking.id }
}

const line = async (maya: Parameters<typeof as>[0], bookingId: string) => (await as(maya)('payments.toPay', {}))?.items.find((i) => i.bookingId === bookingId)

describe('one booking is paid one way: no card while an “I’ve sent it” is open', () => {
  it('a part claim: To pay shows the rest with the waiting line, the page offers no card, and checkout refuses', async () => {
    const { maya, bookingId } = await claimed()
    expect(await line(maya, bookingId)).toMatchObject({ amountCents: 4000, howText: 'Pay Alex by Venmo', dueText: 'Waiting for Alex to confirm your $20' })
    const page = await as(maya)('bookings.get', { bookingId })
    expect(page).toMatchObject({ payByCard: null, canPayBalance: false })
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
  })

  it('a full claim: nothing to pay and no card', async () => {
    const { maya, bookingId } = await claimed(null)
    expect(await line(maya, bookingId)).toBeUndefined()
    expect((await as(maya)('bookings.get', { bookingId })).payByCard).toBeNull()
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
  })

  it('Not yet: the whole amount is owed again and the card pays all of it', async () => {
    const { coach, maya, bookingId } = await claimed()
    await as(coach)('bookings.notReceived', { bookingId })
    expect((await line(maya, bookingId))!.amountCents).toBe(6000)
    expect((await as(maya)('bookings.get', { bookingId })).payByCard).toEqual({ amountCents: 6000, processingFeeCents: processingFeeCents(6000), totalCents: 6000 + processingFeeCents(6000) })
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    expect(await db.query(`SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1 AND status = 'pending'`, [bookingId])).toEqual([{ a: 6000, f: processingFeeCents(6000) }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'paid' }])
    expect(await line(maya, bookingId)).toBeUndefined()
  })

  it('Got it: nothing is owed', async () => {
    const { coach, maya, bookingId } = await claimed()
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    expect(await line(maya, bookingId)).toBeUndefined()
    expect(await db.query(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [bookingId])).toEqual([{ s: 'paid_external' }])
  })

  it('a rain-out with a part claim asks the coach to send back what is left of the claim', async () => {
    const { coach, sessionId, bookingId } = await claimed()
    await db.query(`UPDATE bookings SET sent_back_cents = 500 WHERE id = $1`, [bookingId])
    await as(coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    const [check] = await db.query<{ back: number }>(`SELECT back_cents AS back FROM claim_checks WHERE booking_id = $1`, [bookingId])
    expect(check.back).toBe(1500)
  })
})

describe('the same rule for a camp', () => {
  it('no card while a claim is open; after Not yet, the card pays the whole balance', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'adults', methods: ['venmo', 'card'], capacity: 10,
      schedule: { startDate: day(20), endDate: day(21), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', entries: [{ playerId: maya.playerId, optionId }] })
    const registrationId = signed.registrations[0].id
    await as(maya)('events.markSent', { registrationId, method: 'venmo' })
    await db.query(`UPDATE event_registrations SET sent_cents = 10000 WHERE id = $1`, [registrationId])
    expect((await as(maya)('payments.toPay', {}))!.items[0]).toMatchObject({ amountCents: 20000, dueText: 'Waiting for Alex to confirm your $100' })
    await expect(as(maya)('events.payBalance', { registrationId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    await as(coach)('events.notReceived', { registrationId })
    const { checkoutUrl } = await as(maya)('events.payBalance', { registrationId })
    expect(await db.query(`SELECT amount_cents AS a FROM payments WHERE registration_id = $1 AND status = 'pending'`, [registrationId])).toEqual([{ a: 30000 }])
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s FROM event_registrations WHERE id = $1`, [registrationId])).toEqual([{ s: 'paid' }])
  })
})

describe('telling the coach about money closes any card page still open', () => {
  it('I’ve sent it, Not yet and Mark paid each close an open balance checkout', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card'], cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    const open = () => db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'`, [booking.id])
    await as(maya)('bookings.payBalance', { bookingId: booking.id })
    expect(await open()).toHaveLength(1)
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect(await open()).toEqual([])
    await as(coach)('bookings.notReceived', { bookingId: booking.id })
    await as(maya)('bookings.payBalance', { bookingId: booking.id })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    expect(await open()).toEqual([])
  })
})

describe('Mark paid takes only the ways the lesson takes', () => {
  it('refuses a way the lesson doesn’t take, and refuses outright on a card-only lesson', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const venmoOnly = await makeSeries(coach, { title: 'Venmo Clinic', capacity: 4, priceCents: 3000, methods: ['venmo'] })
    const cardOnly = await makeSeries(coach, { title: 'Card Clinic', capacity: 4, priceCents: 3000, methods: ['card'], cardTiming: 'after_session', startTime: '08:00' })
    const maya = await makeUser('Maya Chen')
    const a = await as(maya)('bookings.create', { sessionId: venmoOnly.sessionIds[0], method: 'venmo' })
    await expect(as(coach)('bookings.markPaid', { bookingId: a.booking.id, method: 'cash' })).rejects.toMatchObject({ details: { reason: 'method_not_accepted' } })
    await as(coach)('bookings.markPaid', { bookingId: a.booking.id, method: null })
    const b = await as(maya)('bookings.create', { sessionId: cardOnly.sessionIds[0], method: 'card' })
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1`, [b.booking.id])
    await expect(as(coach)('bookings.markPaid', { bookingId: b.booking.id, method: null })).rejects.toMatchObject({ details: { reason: 'card_only' } })
  })
})
