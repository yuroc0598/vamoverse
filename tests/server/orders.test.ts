import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevProcessor } from '@/server/modules/payments/dev'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { processingFeeCents } from '@/lib/fees'
import { feeShares } from '@/server/modules/payments/orders'
import { expireHolds } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety, inviteCode } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const y = new Date().getUTCFullYear()

async function parentWithKids(coach: ProviderActor): Promise<{ dave: Actor; mia: string; leo: string }> {
  const dave = await makeUser('Dave Kim')
  const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${y - 12}-05-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  await as(dave)('clients.join', { code: await inviteCode(coach), playerId: mia })
  return { dave, mia, leo }
}

async function cardCoach() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  return coach
}

const notes = (userId: string, kind: string) => db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at`, [userId, kind])

describe('the card fee is charged once on the total', () => {
  it('splits by price share, rounding down, with the leftover on the last one', () => {
    expect(feeShares([4000, 4000])).toEqual([135, 135])
    expect(feeShares([4000, 4000]).reduce((a, b) => a + b)).toBe(processingFeeCents(8000))
    const odd = feeShares([3333, 5000, 1667])
    expect(odd.reduce((a, b) => a + b)).toBe(processingFeeCents(10000))
    expect(odd[0]).toBe(Math.floor((processingFeeCents(10000) * 3333) / 10000))
  })
})

describe('two kids in one lesson, paid by card', () => {
  it('one checkout, both confirmed together, one notice each side; cancelling one refunds only that kid', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
    const quote = await as(dave)('orders.quote', { sessionId, playerIds: [mia, leo], method: 'card' })
    expect(quote).toMatchObject({ playersText: 'Mia and Leo', lines: [{ label: 'Mia', amountText: '$40' }, { label: 'Leo', amountText: '$40' }], feeText: 'Card fee $2.70', totalText: '$82.70', totalCents: 8270, ask: null })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-card-1' })
    expect(booked.order).toMatchObject({ totalCents: 8270, playersText: 'Mia and Leo', text: 'Mia and Leo · $82.70' })
    expect(booked.bookings.map((b) => b.status)).toEqual(['held', 'held'])
    const payments = await db.query<{ amount: number; fee: number; lead: string | null }>(
      `SELECT amount_cents AS amount, processing_fee_cents AS fee, checkout_lead_id AS lead FROM payments WHERE order_id = $1 ORDER BY created_at, id`, [booked.order!.id])
    expect(payments.map((p) => [p.amount, p.fee])).toEqual([[4000, 135], [4000, 135]])
    expect(new Set(payments.map((p) => p.lead)).size).toBe(1)
    const again = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-card-1' })
    expect(again.checkoutUrl).toBe(booked.checkoutUrl)
    expect(await db.query(`SELECT 1 FROM bookings WHERE session_id = $1`, [sessionId])).toHaveLength(2)
    await payCheckout(booked.checkoutUrl)
    expect(await db.query(`SELECT status, payment_status AS p FROM bookings WHERE order_id = $1`, [booked.order!.id])).toEqual([{ status: 'confirmed', p: 'paid' }, { status: 'confirmed', p: 'paid' }])
    expect(await notes(dave.userId, 'booking.confirmed')).toEqual([{ title: 'You’re booked: Junior Clinic', body: expect.stringMatching(/^Mia and Leo · /) }])
    expect((await notes(coach.userId, 'booking.new')).map((n) => n.title)).toEqual(['Mia and Leo booked'])
    const intents = await db.query<{ intent: string }>(`SELECT DISTINCT payment_intent_id AS intent FROM payments WHERE order_id = $1`, [booked.order!.id])
    expect(intents).toHaveLength(1)
    await as(dave)('bookings.cancel', { bookingId: booked.bookings[1].id })
    expect(await db.query(`SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1`, [booked.bookings[1].id])).toEqual([{ r: 4000, f: 135 }])
    expect(await db.query(`SELECT refund_requested_cents AS r FROM payments WHERE booking_id = $1`, [booked.bookings[0].id])).toEqual([{ r: 0 }])
  })

  it('if there aren’t spots for both, nothing is booked', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 1, methods: ['cash'], priceCents: 4000, startDate: daysFromToday(5) })
    await expect(as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'cash', requestId: 'req-full-1' }))
      .rejects.toMatchObject({ details: { reason: 'not_enough_spots', spotsLeft: 1 }, message: 'Only 1 spot left, so there isn’t room for everyone you picked.' })
    expect(await db.query(`SELECT 1 FROM bookings WHERE session_id = $1`, [sessionId])).toEqual([])
    expect(await db.query(`SELECT 1 FROM orders`)).toEqual([])
  })

  it('one kid who can’t book blocks both, and the message names the kid', async () => {
    const coach = await cardCoach()
    const { dave, mia } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Adult Drill', audience: 'adults', capacity: 4, methods: ['cash'], priceCents: 4000, startDate: daysFromToday(5) })
    await expect(as(dave)('bookings.create', { sessionId, playerIds: [dave.playerId, mia], method: 'cash', requestId: 'req-mixed-1' })).rejects.toMatchObject({ message: 'Mia: This session is for adults.' })
    expect(await db.query(`SELECT 1 FROM bookings WHERE session_id = $1`, [sessionId])).toEqual([])
  })

  it('holds for both run out together', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-hold-1' })
    await db.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [booked.bookings[0].id])
    await expireHolds(db)
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE order_id = $1`, [booked.order!.id])).map((r) => r.status)).toEqual(['expired', 'expired'])
  })
})

describe('a kid cancelled before the order is paid', () => {
  async function heldPair(requestId: string) {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId })
    return { coach, dave, booked }
  }

  it('closes the old checkout; Pay opens a new one for the kid still held, with the fee on their price alone', async () => {
    const expire = vi.spyOn(DevProcessor.prototype, 'expireCheckout')
    const { dave, booked } = await heldPair('req-drop-1')
    const [mia, leo] = booked.bookings
    await as(dave)('bookings.cancel', { bookingId: leo.id })
    expect(expire).toHaveBeenCalledTimes(1)
    expect(await db.query(`SELECT 1 FROM payments WHERE order_id = $1 AND status = 'pending'`, [booked.order!.id])).toEqual([])
    expect((await db.query<{ fee: number }>(`SELECT fee_share_cents AS fee FROM bookings WHERE id = $1`, [mia.id]))[0].fee).toBe(processingFeeCents(4000))
    const { checkoutUrl } = await as(dave)('bookings.checkout', { bookingId: mia.id })
    expect(checkoutUrl).not.toBe(booked.checkoutUrl)
    expect(await db.query(`SELECT booking_id AS b, amount_cents AS a, processing_fee_cents AS f FROM payments WHERE order_id = $1 AND status = 'pending'`, [booked.order!.id]))
      .toEqual([{ b: mia.id, a: 4000, f: processingFeeCents(4000) }])
    expect((await as(dave)('bookings.checkout', { bookingId: mia.id })).checkoutUrl).toBe(checkoutUrl)
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT id, status, payment_status AS p FROM bookings WHERE order_id = $1 ORDER BY order_position`, [booked.order!.id]))
      .toEqual([{ id: mia.id, status: 'confirmed', p: 'paid' }, { id: leo.id, status: 'cancelled', p: 'none' }])
  })

  it('if the old checkout is paid anyway, only the cancelled kid’s part is refunded and the other is booked', async () => {
    const { coach, dave, booked } = await heldPair('req-drop-2')
    await as(dave)('bookings.cancel', { bookingId: booked.bookings[1].id })
    await payCheckout(booked.checkoutUrl)
    expect(await db.query(`SELECT b.status, p.refund_requested_cents AS r, p.fee_refund_requested_cents AS f FROM bookings b JOIN payments p ON p.booking_id = b.id AND p.paid_at IS NOT NULL
      WHERE b.order_id = $1 ORDER BY b.order_position`, [booked.order!.id])).toEqual([{ status: 'confirmed', r: 0, f: 0 }, { status: 'cancelled', r: 4000, f: 135 }])
    expect(await notes(dave.userId, 'booking.refunded')).toEqual([{ title: 'Refunded: Leo’s spot', body: 'Leo was cancelled before your payment went through, so we refunded their part ($41.35).' }])
    expect((await notes(dave.userId, 'booking.confirmed')).map((n) => n.body)).toEqual([expect.stringMatching(/^Mia · /)])
    const mia = booked.bookings[0]
    expect(await db.query(`SELECT fee_share_cents AS fee FROM bookings WHERE id = $1`, [mia.id])).toEqual([{ fee: 135 }])
    await as(coach)('bookings.cancel', { bookingId: mia.id })
    expect(await db.query(`SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1 AND paid_at IS NOT NULL`, [mia.id])).toEqual([{ r: 4000, f: 135 }])
  })

  it('at a camp: Pay builds a new checkout for the kid still held; a late payment of the old one refunds only the cancelled kid', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { eventId, optionId } = await campFor(coach, ['card'])
    const signed = await as(dave)('events.register', { eventId, photoConsent: true, method: 'card', requestId: 'req-drop-camp', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] })
    const [miaReg, leoReg] = signed.registrations
    await as(dave)('events.cancelRegistration', { registrationId: leoReg.id })
    expect(await db.query(`SELECT 1 FROM payments WHERE order_id = $1 AND status = 'pending'`, [signed.order!.id])).toEqual([])
    const { checkoutUrl } = await as(dave)('events.checkout', { registrationId: miaReg.id })
    expect(await db.query(`SELECT registration_id AS r, amount_cents AS a, processing_fee_cents AS f FROM payments WHERE order_id = $1 AND status = 'pending'`, [signed.order!.id]))
      .toEqual([{ r: miaReg.id, a: 24000, f: processingFeeCents(24000) }])
    await payCheckout(signed.checkoutUrl)
    expect(await db.query(`SELECT r.status, p.refund_requested_cents AS refunded FROM event_registrations r JOIN payments p ON p.registration_id = r.id AND p.paid_at IS NOT NULL
      WHERE r.order_id = $1 ORDER BY r.order_position`, [signed.order!.id])).toEqual([{ status: 'confirmed', refunded: 0 }, { status: 'cancelled', refunded: 24000 }])
    expect((await notes(dave.userId, 'event.refunded')).map((n) => n.title)).toEqual(['Refunded: Leo’s spot'])
    expect(await db.query(`SELECT fee_share_cents AS fee FROM event_registrations WHERE id = $1`, [miaReg.id])).toEqual([{ fee: feeShares([24000, 24000])[0] }])
    await payCheckout(checkoutUrl)
    expect((await db.query<{ r: number }>(`SELECT refund_requested_cents AS r FROM payments WHERE registration_id = $1 AND status <> 'canceled' ORDER BY paid_at`, [miaReg.id])).map((p) => p.r)).toEqual([0, 24000])
  })

  it('two sign-ups sent at once with the same request make one order', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { eventId, optionId } = await campFor(coach, ['card'])
    const input = { eventId, photoConsent: true, method: 'card' as const, requestId: 'req-camp-twice', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] }
    const [a, b] = await Promise.all([as(dave)('events.register', input), as(dave)('events.register', input)])
    expect(a.order!.id).toBe(b.order!.id)
    expect(await db.query(`SELECT 1 FROM event_registrations WHERE event_id = $1`, [eventId])).toHaveLength(2)
    expect(await db.query(`SELECT 1 FROM orders`)).toHaveLength(1)
  })
})

describe('backing out of card checkout', () => {
  it('the booking says how long the spot is held; Let it go frees both kids and closes the card page', async () => {
    const expire = vi.spyOn(DevProcessor.prototype, 'expireCheckout')
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-letgo-1' })
    const page = await as(dave)('bookings.get', { bookingId: booked.bookings[0].id })
    expect(page.hold).toMatchObject({ payLabel: 'Pay', letGoLabel: 'Let go' })
    expect(page.hold!.text).toMatch(/^Pay \$\d+\.\d\d by card to keep Mia and Leo’s spots \(until \d{1,2}:\d{2} [AP]M\)\.$/)
    expect((await as(coach)('bookings.get', { bookingId: booked.bookings[0].id })).hold).toBeNull()
    const stranger = await makeUser('Sam')
    await expect(as(stranger)('checkout.letGo', { bookingId: booked.bookings[0].id })).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(dave)('checkout.letGo', { bookingId: booked.bookings[0].id })).toEqual({ released: true, message: 'Done. The spot is free for someone else.' })
    expect(await db.query(`SELECT status FROM bookings WHERE order_id = $1`, [booked.order!.id])).toEqual([{ status: 'expired' }, { status: 'expired' }])
    expect(await db.query(`SELECT 1 FROM payments WHERE order_id = $1 AND status = 'pending'`, [booked.order!.id])).toEqual([])
    expect(expire).toHaveBeenCalledTimes(1)
    expect((await as(dave)('bookings.get', { bookingId: booked.bookings[0].id })).hold).toBeNull()
    await expect(as(dave)('checkout.letGo', { bookingId: booked.bookings[1].id })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'not_held' } })
  })

  it('works the same for a camp sign-up', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { eventId, optionId } = await campFor(coach, ['card'])
    const signed = await as(dave)('events.register', { eventId, photoConsent: true, method: 'card', requestId: 'req-letgo-camp', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] })
    const page = await as(dave)('events.registration', { registrationId: signed.registrations[1].id })
    expect(page.hold!.text).toMatch(/^Pay \$[\d,]+\.\d\d by card to keep Mia and Leo’s spots \(until /)
    await as(dave)('checkout.letGo', { registrationId: signed.registrations[1].id })
    expect(await db.query(`SELECT status FROM event_registrations WHERE order_id = $1`, [signed.order!.id])).toEqual([{ status: 'expired' }, { status: 'expired' }])
    expect(await db.query(`SELECT 1 FROM payments WHERE order_id = $1 AND status = 'pending'`, [signed.order!.id])).toEqual([])
    await expect(as(dave)('checkout.letGo', { bookingId: 'x', registrationId: 'y' })).rejects.toMatchObject({ code: 'bad_request' })
  })
})

async function campFor(coach: ProviderActor, methods: string[]) {
  const made = await as(coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'juniors', methods, capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  return { eventId: made.event.id, optionId: (await as(coach)('events.get', { eventId: made.event.id })).options[0].id }
}

describe('two kids paid by Venmo: one “I’ve sent it”, one “Yes, got it”', () => {
  it('the coach sees one row for the total and answers once', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-venmo-1' })
    expect(booked.bookings.map((b) => [b.status, b.paymentStatus])).toEqual([['confirmed', 'due'], ['confirmed', 'due']])
    expect(booked.checkoutUrl).toBeNull()
    const page = await as(dave)('bookings.get', { bookingId: booked.bookings[0].id })
    expect(page.order).toMatchObject({ text: 'Mia and Leo · $80 ($40 each)' })
    expect(page.howToPay).toMatchObject({ amountCents: 8000 })
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    expect((await notes(coach.userId, 'payment.sent'))[0].title).toBe('Dave Kim says they sent $80 by Venmo for Mia and Leo')
    const claims = (await as(coach)('money.summary', {})).claims!
    expect(claims.rows).toHaveLength(1)
    expect(claims.rows[0]).toMatchObject({ orderId: booked.order!.id, playerName: 'Mia and Leo', amountCents: 8000, text: 'Says they sent $80 by Venmo', bookingIds: booked.bookings.map((b) => b.id) })
    await as(coach)('orders.markPaid', { orderId: booked.order!.id, method: 'venmo' })
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM bookings WHERE order_id = $1`, [booked.order!.id])).map((r) => r.p)).toEqual(['paid_external', 'paid_external'])
    expect((await notes(dave.userId, 'payment.received')).map((n) => n.body)).toEqual(['Alex got your $80 by Venmo for Mia and Leo’s Junior Clinic.'])
    expect((await as(coach)('money.summary', {})).claims).toBeNull()
  })

  it('“Not yet” reopens both', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-venmo-2' })
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    await as(coach)('orders.notReceived', { orderId: booked.order!.id })
    expect((await db.query<{ sent: Date | null }>(`SELECT sent_at AS sent FROM bookings WHERE order_id = $1`, [booked.order!.id])).map((r) => r.sent)).toEqual([null, null])
    expect(await notes(dave.userId, 'payment.not_received')).toHaveLength(1)
  })
})

describe('two kids at one camp', () => {
  async function camp(coach: ProviderActor, methods: string[]) {
    const made = await as(coach)('events.create', {
      title: 'Winter Junior Camp', audience: 'juniors', methods, capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    return { eventId: made.event.id, optionId: (await as(coach)('events.get', { eventId: made.event.id })).options[0].id }
  }

  it('one card checkout for both, one sign-up notice', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { eventId, optionId } = await camp(coach, ['card'])
    const signed = await as(dave)('events.register', { eventId, photoConsent: true, method: 'card', requestId: 'req-camp-1', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] })
    expect(signed.order).toMatchObject({ playersText: 'Mia and Leo', totalCents: 48000 + processingFeeCents(48000) })
    await payCheckout(signed.checkoutUrl)
    expect((await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE order_id = $1`, [signed.order!.id])).map((r) => r.status)).toEqual(['confirmed', 'confirmed'])
    expect((await notes(dave.userId, 'event.registered')).map((n) => n.title)).toEqual(['You’re signed up: Winter Junior Camp'])
  })

  it('a kid outside the ages blocks the sign-up for both', async () => {
    const coach = await cardCoach()
    const { dave, mia } = await parentWithKids(coach)
    const tiny = (await as(dave)('family.addJunior', { displayName: 'Tia Kim', birthDate: `${y - 5}-01-01`, guardianConsent: true, level: { tier: 'red_ball' } }))!.id
    const { eventId, optionId } = await camp(coach, ['card'])
    await expect(as(dave)('events.register', { eventId, photoConsent: true, method: 'card', requestId: 'req-camp-2', entries: [{ playerId: mia, optionId }, { playerId: tiny, optionId }] }))
      .rejects.toMatchObject({ message: expect.stringMatching(/^Tia is \d+\. This camp is for ages 8–14\.$/) })
    expect(await db.query(`SELECT 1 FROM event_registrations WHERE event_id = $1`, [eventId])).toEqual([])
  })

  it('Venmo: one “I’ve sent it” for the total', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { eventId, optionId } = await camp(coach, ['venmo'])
    const signed = await as(dave)('events.register', { eventId, photoConsent: true, method: 'venmo', requestId: 'req-camp-3', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] })
    const page = await as(dave)('events.registration', { registrationId: signed.registrations[0].id })
    expect(page.howToPay).toMatchObject({ amountCents: 48000 })
    await as(dave)('orders.markSent', { orderId: signed.order!.id, method: 'venmo' })
    const money = await as(coach)('money.summary', {})
    expect(money.owedEvents).toEqual([])
    expect(money.claims!.rows).toEqual([expect.objectContaining({ orderId: signed.order!.id, amountCents: 48000, playerName: 'Mia and Leo' })])
    await as(coach)('orders.markPaid', { orderId: signed.order!.id })
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM event_registrations WHERE order_id = $1`, [signed.order!.id])).map((r) => r.p)).toEqual(['paid_external', 'paid_external'])
  })
})

describe('you can’t book your own lesson time', () => {
  it('is refused on the server', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, methods: ['cash'], priceCents: 4000, audience: 'adults' })
    await db.query(`UPDATE players SET tier = 'intermediate' WHERE id = $1`, [coach.playerId])
    await db.query(`UPDATE users SET plays_tennis = true WHERE id = $1`, [coach.userId])
    await expect(as(coach)('bookings.create', { sessionId, method: 'cash' })).rejects.toMatchObject({ details: { reason: 'own_session' } })
  })
})

describe('a card that didn’t go through on one kid of an order', () => {
  it('To pay, the page and the card charge all ask for the same amount after a late cancel', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-late-failed' })
    await payCheckout(booked.checkoutUrl)
    const miaBooking = booked.bookings[0].id
    await db.query(`UPDATE bookings SET status = 'late_cancelled', payment_status = 'failed', balance_due_cents = 2000 WHERE id = $1`, [miaBooking])
    const line = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.bookingId === miaBooking)!
    const expected = 2000 + processingFeeCents(2000)
    expect(line.amountCents).toBe(expected)
    expect((await as(dave)('bookings.get', { bookingId: miaBooking })).payByCard?.totalCents).toBe(expected)
    await as(dave)('bookings.payBalance', { bookingId: miaBooking })
    const [charge] = await db.query<{ total: number }>(`SELECT amount_cents + processing_fee_cents AS total FROM payments WHERE booking_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1`, [miaBooking])
    expect(charge.total).toBe(expected)
  })
})

describe('an order where only one kid’s card didn’t go through', () => {
  it('To pay adds the card fee on that kid’s part only', async () => {
    const coach = await cardCoach()
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-one-failed' })
    await payCheckout(booked.checkoutUrl)
    await db.query(`UPDATE bookings SET payment_status = 'due', pay_method = 'cash', card_timing = NULL WHERE id = $1`, [booked.bookings[0].id])
    await db.query(`UPDATE bookings SET payment_status = 'failed' WHERE id = $1`, [booked.bookings[1].id])
    const item = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.orderId === booked.order!.id)!
    expect(item.amountCents).toBe(8000 + processingFeeCents(4000))
    expect(item.howText).toBe('Pay by card')
  })
})

describe('paying an order by card while every kid has an open I’ve sent it', () => {
  it('refuses with claim_pending, naming the coach', async () => {
    const coach = await cardCoach()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo', 'card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-claim-order' })
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    await expect(as(dave)('orders.payByCard', { orderId: booked.order!.id })).rejects.toMatchObject({ details: { reason: 'claim_pending' }, message: expect.stringMatching(/^You told \S+ you paid\. Waiting for \S+ to confirm\.$/) })
  })
})

describe('Not yet on a family order', () => {
  it('returns a message naming the kids', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-notyet-order' })
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    expect((await as(coach)('orders.notReceived', { orderId: booked.order!.id })).message).toBe('We told Mia and Leo it hasn’t arrived.')
  })
})

describe('Not yet on an order after one kid was cancelled', () => {
  it('names only the kids whose claim it cleared', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-notyet-cancelled' })
    const leoBooking = booked.bookings.find((b) => b.playerName.startsWith('Leo'))!
    await as(dave)('bookings.cancel', { bookingId: leoBooking.id })
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    expect((await as(coach)('orders.notReceived', { orderId: booked.order!.id })).message).toBe('We told Mia it hasn’t arrived.')
  })
})

describe('two kids in one order, both cards declined, on a lesson that also takes Venmo', () => {
  it('To pay and To do show the plain total with both ways, and the card figure matches the order checkout', async () => {
    const coach = await cardCoach()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo', 'card'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-both-failed' })
    await payCheckout(booked.checkoutUrl)
    await db.query(`UPDATE bookings SET payment_status = 'failed' WHERE order_id = $1`, [booked.order!.id])
    const item = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.orderId === booked.order!.id)!
    const cardTotal = 18000 + processingFeeCents(18000)
    const dollars = (cents: number) => '$' + (cents / 100).toFixed(2)
    expect(item).toMatchObject({ amountCents: 18000, method: 'venmo', howText: '$180 by Venmo, or ' + dollars(cardTotal) + ' by card' })
    const card = (await as(dave)('todo.list', {})).cards.find((c) => c.kind === 'pay' && c.text.includes('Junior Clinic'))!
    expect(card.text).toMatch(/^Pay \$180 for Junior Clinic \(Mia and Leo\)/)
    expect(feeShares([9000, 9000]).reduce((n, s) => n + s, 0)).toBe(processingFeeCents(18000))
  })
})

describe('an order where one kid’s card was declined and the other switched to Venmo', () => {
  it('quotes the card on the whole order total, as the order checkout charges it', async () => {
    const coach = await cardCoach()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { dave, mia, leo } = await parentWithKids(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo', 'card'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(5) })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-mixed-order' })
    await payCheckout(booked.checkoutUrl)
    await db.query(`UPDATE bookings SET payment_status = 'failed' WHERE order_id = $1`, [booked.order!.id])
    const [a, b] = booked.bookings
    await as(dave)('bookings.changeMethod', { bookingId: b.id, method: 'venmo' })
    expect(await db.query(`SELECT pay_method AS m, payment_status AS s FROM bookings WHERE id = ANY($1) ORDER BY order_position`, [[a.id, b.id]])).toEqual([{ m: 'card', s: 'failed' }, { m: 'venmo', s: 'due' }])
    const item = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.orderId === booked.order!.id)!
    const dollars = (cents: number) => '$' + (cents / 100).toFixed(2)
    expect(item.amountCents).toBe(18000)
    expect(item.howText).toBe('$180 by Venmo, or ' + dollars(18000 + processingFeeCents(18000)) + ' by card')
  })
})
