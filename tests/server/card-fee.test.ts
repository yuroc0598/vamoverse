import { todayIn } from '@/lib/time'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { processingFeeCents } from '@/lib/fees'
import { splitRefundedTotal } from '@/server/modules/payments/core'
import { getProcessor } from '@/server/modules/payments/processor'
import { applyProcessorEvent } from '@/server/modules/payments/settlement'
import { completeSessions } from '@/server/modules/bookings/engine'
import { runEffects } from '@/server/modules/payments/settlement'
import { resetDb } from '../helpers/db'
import { bookPayAfterPrivate, inDays, makePaidSeries, makeUser, payCheckout, startSession } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks() })

const paymentFor = async (bookingId: string) => (await db.query<{ id: string; amount_cents: number; processing_fee_cents: number; platform_fee_cents: number; refunded_cents: number; fee_refunded_cents: number; payment_intent_id: string | null }>(
  `SELECT id, amount_cents, processing_fee_cents, platform_fee_cents, refunded_cents, fee_refunded_cents, payment_intent_id FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [bookingId]))[0]

describe('the fee', () => {
  it('is Stripe’s 2.9% + 30¢ grossed up, so the price arrives in full', () => {
    expect(processingFeeCents(10_000)).toBe(330)
    expect(processingFeeCents(4_000)).toBe(151)
    expect(processingFeeCents(100)).toBe(34)
    expect(processingFeeCents(0)).toBe(0)
    for (const price of [100, 999, 4_000, 6_050, 9_000, 12_345, 100_000, 1_000_000]) {
      const charged = price + processingFeeCents(price)
      expect(charged - Math.round(charged * 0.029) - 30).toBeGreaterThanOrEqual(price)
    }
  })
})

describe('charges', () => {
  it('a checkout charges price + fee; the platform fee stays on the price', async () => {
    const processor = await getProcessor()
    const checkout = vi.spyOn(processor, 'createCheckout')
    const { sessionIds: [sessionId] } = await makePaidSeries({ priceCents: 10_000, startDate: inDays(5) })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 10_000, processingFeeCents: 330, platformFeeCents: 200 }))
    await payCheckout(booked.checkoutUrl)
    expect(await paymentFor(booked.booking.id)).toMatchObject({ amount_cents: 10_000, processing_fee_cents: 330, platform_fee_cents: 200 })
    const { payments: [receipt] } = await as(maya)('payments.mine', {})
    expect(receipt).toMatchObject({ amountCents: 10_000, processingFeeCents: 330, totalCents: 10_330 })
  })

  it('a saved card charged after the session gets the same fee', async () => {
    const processor = await getProcessor()
    const charge = vi.spyOn(processor, 'chargeOffSession')
    const { coach, sessionId, bookingId } = await bookPayAfterPrivate()
    await startSession(sessionId, 4)
    await runEffects(db, await completeSessions(db))
    expect(charge).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 9_000, processingFeeCents: 300, platformFeeCents: 180 }))
    const month = await as(coach)('money.month', { month: todayIn('America/Los_Angeles').slice(0, 7) })
    expect(month.rows.find((r) => r.type === 'payment')).toMatchObject({ amountCents: 9_000, processingFeeCents: 300, platformFeeCents: 180, netCents: 8_820 })
    expect(month).toMatchObject({ collectedCents: 9_000, processingFeesCents: 300, netCents: 8_820 })
    const { csv } = await as(coach)('money.monthCsv', { month: todayIn('America/Los_Angeles').slice(0, 7) })
    expect(csv.split('\r\n')[0]).toBe('Date,Type,Description,Payer,Purpose,Price,Processing fee,Platform fee,Net,Payment ID')
    expect(csv).toContain(',90.00,3.00,1.80,88.20,')
    expect(bookingId).toBeTruthy()
  })

  it('packages and owed balances show the fee before the checkout opens', async () => {
    const { coach } = await makePaidSeries()
    const saved = await as(coach)('packages.save', { name: '10 privates', credits: 10, priceCents: 80_000, validDays: 180, durationMinutes: 60, kinds: ['private'], active: true })
    expect(saved).toMatchObject({ priceCents: 80_000, processingFeeCents: processingFeeCents(80_000), totalCents: 80_000 + processingFeeCents(80_000) })
    expect((await as(coach)('packages.list', {}))[0]).toMatchObject({ processingFeeCents: processingFeeCents(80_000) })
  })
})

describe('refunds (P4, D10)', () => {
  it('a player’s own full cancellation returns the price and the fee (owner rule); the coach gives back the price minus our plan fee', async () => {
    const processor = await getProcessor()
    const refund = vi.spyOn(processor, 'refund')
    const reverse = vi.spyOn(processor, 'reverseTransfer')
    const { sessionIds: [sessionId] } = await makePaidSeries({ startDate: inDays(5) })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    await as(maya)('bookings.cancel', { bookingId: booked.booking.id })
    const p = await paymentFor(booked.booking.id)
    expect(refund).toHaveBeenCalledWith(p.payment_intent_id, 4_151, expect.any(String))
    expect(reverse).toHaveBeenCalledWith(p.payment_intent_id, 3_920, expect.any(String))
    expect(p).toMatchObject({ refunded_cents: 4_000, fee_refunded_cents: 151 })
  })

  it('when the coach cancels, everything comes back, fee included', async () => {
    const processor = await getProcessor()
    const refund = vi.spyOn(processor, 'refund')
    const reverse = vi.spyOn(processor, 'reverseTransfer')
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ startDate: inDays(5) })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    await as(coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    const p = await paymentFor(booked.booking.id)
    expect(refund).toHaveBeenCalledWith(p.payment_intent_id, 4_151, expect.any(String))
    expect(reverse).toHaveBeenCalledWith(p.payment_intent_id, 3_920, expect.any(String))
    expect(p).toMatchObject({ refunded_cents: 4_000, fee_refunded_cents: 151 })
    expect(await db.query(`SELECT amount_cents, processing_fee_cents, platform_fee_refunded_cents FROM payment_refunds WHERE payment_id = $1`, [p.id]))
      .toEqual([{ amount_cents: 4_000, processing_fee_cents: 151, platform_fee_refunded_cents: 80 }])
    await applyProcessorEvent(db, 'evt_refunded', { type: 'payment.refunded', paymentIntentId: p.payment_intent_id!, refundedCents: 4_151 }, 'stripe')
    expect(await db.query(`SELECT 1 FROM payment_refunds WHERE payment_id = $1`, [p.id])).toHaveLength(1)
    const { payments: [receipt] } = await as(maya)('payments.mine', {})
    expect(receipt).toMatchObject({ refundedCents: 4_000, processingFeeRefundedCents: 151 })
  })

  it('splits a processor-reported total: the app’s requests first, then anything extra as price before fee', () => {
    const p = { amountCents: 10_000, processingFeeCents: 330, refundRequestedCents: 5_000, feeRefundRequestedCents: 165 }
    expect(splitRefundedTotal(p, 5_165)).toEqual({ price: 5_000, fee: 165 })
    expect(splitRefundedTotal(p, 5_000)).toEqual({ price: 5_000, fee: 0 })
    expect(splitRefundedTotal(p, 10_330)).toEqual({ price: 10_000, fee: 330 })
    expect(splitRefundedTotal({ ...p, refundRequestedCents: 0, feeRefundRequestedCents: 0 }, 10_100)).toEqual({ price: 10_000, fee: 100 })
  })
})

describe('refund and reversal are separate, retried steps (review #1)', () => {
  it('retries a failed transfer reversal even after Stripe reports the refund', async () => {
    const processor = await getProcessor()
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ startDate: inDays(5) })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    const refund = vi.spyOn(processor, 'refund')
    const reverse = vi.spyOn(processor, 'reverseTransfer').mockRejectedValueOnce(new Error('stripe down'))
    await as(coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    const p = await paymentFor(booked.booking.id)
    expect(refund).toHaveBeenCalledTimes(1)
    expect(refund).toHaveBeenCalledWith(p.payment_intent_id, 4_151, expect.any(String))
    expect(p).toMatchObject({ refunded_cents: 4_000, fee_refunded_cents: 151 })
    await applyProcessorEvent(db, 'evt_refunded_retry', { type: 'payment.refunded', paymentIntentId: p.payment_intent_id!, refundedCents: 4_151 }, 'stripe')
    const { runPaymentJobs } = await import('@/server/modules/payments/settlement')
    await runPaymentJobs(db)
    expect(refund).toHaveBeenCalledTimes(1)
    expect(reverse).toHaveBeenLastCalledWith(p.payment_intent_id, 3_920, expect.any(String))
    expect((await db.query<{ reversed_cents: number }>(`SELECT reversed_cents FROM payments WHERE id = $1`, [p.id]))[0].reversed_cents).toBe(3_920)
    await runPaymentJobs(db)
    expect(reverse).toHaveBeenCalledTimes(2)
  })

  it('asks the processor for target totals for that payment, so a retry never repeats an earlier refund', async () => {
    const processor = await getProcessor()
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ startDate: inDays(5) })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    const refund = vi.spyOn(processor, 'refund')
    await as(coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    const [first] = refund.mock.calls
    expect(first.slice(1)).toEqual([4_151, expect.stringMatching(/^pay_[a-z0-9]+$/)])
  })
})
