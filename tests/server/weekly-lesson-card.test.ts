import { beforeEach, expect, it } from 'vitest'
import { db } from '@/server/db'
import { processingFeeCents } from '@/lib/fees'
import { weekdayOf } from '@/lib/time'
import { chargeDayBefore, requireBooking } from '@/server/modules/bookings/engine'
import { cardSetupText } from '@/server/modules/bookings/checkout'
import { requireSession } from '@/server/modules/schedule/sessions'
import { activatePurchase, createPurchase } from '@/server/modules/packages/packages'
import { runEffects } from '@/server/modules/payments/settlement'
import { simulate } from '@/server/modules/payments/simulator'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, moveSessionSoon, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function weekly(kind: 'private' | 'hitting' = 'private') {
  const coach = await makeProvider('Alex', { hitting: true })
  await connectPayouts(coach)
  const payer = await makeUser('Maya')
  const startDate = inDays(4)
  const endDate = inDays(18)
  const { sessionIds } = await makeSeries(coach, {
    kind, capacity: 1, startDate, endDate, repeatWeekdays: [weekdayOf(startDate)], methods: ['card'], cardTiming: 'at_booking', priceCents: 4000,
    acceptsCredits: kind === 'private', durationMinutes: 60,
  })
  const input = { sessionId: sessionIds[0], playerIds: [payer.playerId!], method: 'card' as const, useCredit: false, repeat: { untilDate: endDate }, requestId: 'weekly-lesson-card' }
  return { coach, payer, sessionIds, input }
}

it.each(['private', 'hitting'] as const)('uses one retriable card setup, then charges each %s lesson and fee separately', async (kind) => {
  const { payer, sessionIds, input } = await weekly(kind)
  const prices = [4000, 7200, 4000]
  await db.query(`UPDATE sessions SET price_cents = $2 WHERE id = $1`, [sessionIds[1], prices[1]])
  const quote = await as(payer)('orders.quote', input)
  expect(quote.totalCents).toBe(prices.reduce((n, cents) => n + cents + processingFeeCents(cents), 0))
  const first = await as(payer)('bookings.create', input)
  expect(first.bookings.map((b) => [b.status, b.paymentStatus, b.orderId])).toEqual(prices.map(() => ['held', 'due', null]))
  expect(first.checkoutBookingIds).toEqual([first.booking.id])
  expect(first.message).toBe('Save a card to confirm. You’ll be charged the day before each lesson.')
  const ids = first.bookings.map((b) => b.id)
  const retry = await as(payer)('bookings.create', input)
  expect(retry.bookings.map((b) => b.id)).toEqual(ids)
  expect(retry.checkoutUrl).toBe(first.checkoutUrl)
  expect((await as(payer)('bookings.checkout', { bookingId: ids[1] })).checkoutUrl).toBe(first.checkoutUrl)
  const live = await db.query(`SELECT purpose, amount_cents, accept_series FROM payments WHERE booking_id = ANY($1::text[]) AND status = 'pending'`, [ids])
  expect(live).toEqual([{ purpose: 'card_setup', amount_cents: 0, accept_series: true }])
  expect(await cardSetupText(db, await requireBooking(db, ids[0]), await requireSession(db, sessionIds[0]), true)).toContain('Each lesson is charged separately')
  const returnUrl = await simulate(db, 'checkout', new URL(first.checkoutUrl!).searchParams.get('id')!)
  expect(new URL(returnUrl).searchParams.get('status')).toBe('card_saved')
  const done = await as(payer)('bookings.create', input)
  expect(done.checkoutUrl).toBeNull()
  expect(done.checkoutBookingIds).toEqual([])
  expect(done.bookings.map((b) => [b.id, b.status, b.paymentStatus])).toEqual(ids.map((id) => [id, 'confirmed', 'due']))
  const charges = () => db.query(`SELECT booking_id, amount_cents, processing_fee_cents, status, order_id FROM payments WHERE booking_id = ANY($1::text[]) AND purpose = 'booking' ORDER BY amount_cents, booking_id`, [ids])
  expect(await charges()).toEqual([])
  for (const [index, sessionId] of sessionIds.entries()) await moveSessionSoon(sessionId, 2 + index)
  await runEffects(db, await chargeDayBefore(db, ids))
  await runEffects(db, await chargeDayBefore(db, ids))
  const collected = await charges()
  expect(collected).toHaveLength(3)
  expect(collected).toEqual(expect.arrayContaining(ids.map((id, index) => ({ booking_id: id, amount_cents: prices[index], processing_fee_cents: processingFeeCents(prices[index]), status: 'succeeded', order_id: null }))))
})

it('keeps a matching prepaid pack out of weekly Card setup and applies it to only one unpaid lesson', async () => {
  const { coach, payer, sessionIds, input } = await weekly()
  const pack = await as(coach)('packages.save', { name: 'One private lesson', credits: 1, durationMinutes: 60, priceCents: 4000, kinds: ['private'] })
  await activatePurchase(db, await createPurchase(db, pack, payer.userId))
  expect((await as(payer)('sessions.view', { sessionId: sessionIds[0] })).credits).toBe(1)
  await expect(as(payer)('bookings.create', { ...input, method: undefined, useCredit: true })).rejects.toMatchObject({ details: { reason: 'prepaid_not_eligible' } })
  await expect(as(payer)('bookings.create', { ...input, useCredit: true })).rejects.toMatchObject({ details: { reason: 'prepaid_with_method' } })
  expect(await db.query('SELECT id FROM bookings WHERE booked_by_user_id = $1', [payer.userId])).toEqual([])

  const weeklyBooking = await as(payer)('bookings.create', input)
  const ids = weeklyBooking.bookings.map((booking) => booking.id)
  const [lead, ...siblings] = ids
  expect(ids).toHaveLength(3)
  expect(weeklyBooking.checkoutBookingIds).toEqual([lead])
  expect(await db.query(`SELECT booking_id, purpose FROM payments WHERE booking_id = ANY($1::text[]) AND status = 'pending'`, [ids]))
    .toEqual([{ booking_id: lead, purpose: 'card_setup' }])
  expect((await as(payer)('credits.mine', {}))[0].creditsUsed).toBe(0)
  expect((await as(payer)('bookings.get', { bookingId: lead })).prepaidLessonsLeft).toBe(0)
  await payCheckout(weeklyBooking.checkoutUrl)
  expect((await as(payer)('bookings.get', { bookingId: lead })).prepaidLessonsLeft).toBe(1)
  const applied = await as(payer)('bookings.usePrepaid', { bookingId: lead })
  expect(applied.booking).toMatchObject({ paymentStatus: 'credit', payMethod: null, cardTiming: null })
  await as(payer)('bookings.usePrepaid', { bookingId: lead })
  expect((await as(payer)('credits.mine', {}))[0].creditsUsed).toBe(1)

  for (const [index, sessionId] of sessionIds.entries()) await moveSessionSoon(sessionId, 2 + index)
  await runEffects(db, await chargeDayBefore(db, ids))
  const charges = await db.query(`SELECT booking_id, status, amount_cents, order_id FROM payments WHERE booking_id = ANY($1::text[]) AND purpose = 'booking'`, [ids])
  expect(charges).toHaveLength(2)
  expect(charges).toEqual(expect.arrayContaining(siblings.map((id) => ({ booking_id: id, status: 'succeeded', amount_cents: 4000, order_id: null }))))
  expect((await as(payer)('bookings.get', { bookingId: lead })).booking.paymentStatus).toBe('credit')
})

it('charges only the imminent lesson when a weekly card is saved inside that lesson’s charge window', async () => {
  const { payer, sessionIds, input } = await weekly()
  await moveSessionSoon(sessionIds[0])
  const result = await as(payer)('bookings.create', input)
  await payCheckout(result.checkoutUrl)
  const after = await as(payer)('bookings.create', input)
  expect(after.bookings.map((b) => [b.status, b.paymentStatus])).toEqual([['confirmed', 'paid'], ['confirmed', 'due'], ['confirmed', 'due']])
})

it('does not append otherwise unreachable holds to an existing single-lesson card checkout', async () => {
  const { payer, input } = await weekly()
  const single = await as(payer)('bookings.create', { sessionId: input.sessionId, method: 'card', useCredit: false })
  await expect(as(payer)('bookings.create', input)).rejects.toMatchObject({ details: { reason: 'existing_lesson_hold' } })
  expect(await db.query(`SELECT id FROM bookings WHERE booked_by_user_id = $1 AND status = 'held'`, [payer.userId])).toEqual([{ id: single.booking.id }])
  expect((await as(payer)('bookings.checkout', { bookingId: single.booking.id })).checkoutUrl).toBe(single.checkoutUrl)
})
