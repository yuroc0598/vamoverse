import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { executeRefunds } from '@/server/modules/payments/core'
import { getProcessor } from '@/server/modules/payments/processor'
import { applyProcessorEvent } from '@/server/modules/payments/settlement'
import { StripeProcessor } from '@/server/modules/payments/stripe'
import { resetDb } from '../helpers/db'
import { inDays, makePaidSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks() })

function fakeStripe(amount: number) {
  const state = { refunded: 0, reversed: 0 }
  const refunds: { amount: number; key: string }[] = []
  const reversals: { amount: number; key: string }[] = []
  const client = {
    paymentIntents: { retrieve: async () => ({ latest_charge: { amount, amount_refunded: state.refunded, transfer: 'tr_1' } }) },
    charges: { retrieve: async () => ({ amount, amount_refunded: state.refunded, transfer: 'tr_1' }) },
    refunds: { create: async (p: { amount: number }, o: { idempotencyKey: string }) => { refunds.push({ amount: p.amount, key: o.idempotencyKey }); state.refunded += p.amount } },
    transfers: {
      retrieve: async () => ({ amount: amount - 500, amount_reversed: state.reversed }),
      createReversal: async (_id: string, p: { amount: number }, o: { idempotencyKey: string }) => { reversals.push({ amount: p.amount, key: o.idempotencyKey }); state.reversed += p.amount },
    },
  }
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
  const processor = new StripeProcessor()
  vi.unstubAllEnvs()
  Object.assign(processor, { stripe: client })
  return { processor, refunds, reversals, state }
}

describe('refunds can’t be sent twice (N1)', () => {
  it('sends Stripe only what is missing, keyed on what Stripe already refunded', async () => {
    const { processor, refunds, reversals } = fakeStripe(10_000)
    await processor.refund('pi_1', 5_000, 'pay_1')
    await processor.refund('pi_1', 5_000, 'pay_1')
    await processor.refund('pi_1', 8_000, 'pay_1')
    await processor.refund('pi_1', 12_000, 'pay_1')
    expect(refunds).toEqual([
      { amount: 5_000, key: 'refund:pay_1:from:0' },
      { amount: 3_000, key: 'refund:pay_1:from:5000' },
      { amount: 2_000, key: 'refund:pay_1:from:8000' },
    ])
    await processor.reverseTransfer('pi_1', 4_000, 'pay_1')
    await processor.reverseTransfer('pi_1', 4_000, 'pay_1')
    expect(reversals).toEqual([{ amount: 4_000, key: 'reverse:pay_1:from:0' }])
  })

  it('gives two runs that read the same Stripe total the same key, whatever their targets', async () => {
    const { processor, refunds } = fakeStripe(10_000)
    await Promise.all([processor.refund('pi_1', 5_000, 'pay_1'), processor.refund('pi_1', 8_000, 'pay_1')])
    expect(new Set(refunds.map((r) => r.key))).toEqual(new Set(['refund:pay_1:from:0']))
  })

  it('a second run on the same payment reads it again under the lock and finds nothing left to send', async () => {
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ startDate: inDays(5) })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    const [{ id }] = await db.query<{ id: string }>(`SELECT id FROM payments WHERE booking_id = $1`, [booked.booking.id])
    const processor = await getProcessor()
    const refund = vi.spyOn(processor, 'refund').mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 50)))
    await db.query(`UPDATE payments SET refund_requested_cents = amount_cents, fee_refund_requested_cents = processing_fee_cents WHERE id = $1`, [id])
    const results = await Promise.all([executeRefunds(db, [id]), executeRefunds(db, [id])])
    expect(refund).toHaveBeenCalledTimes(1)
    expect(results.sort()).toEqual([0, 1])
    expect((await as(coach)('money.summary', {})).refundedCents).toBe(4_000)
  })

  it('counts a refund made in the Stripe dashboard as asked for, so what was paid stays right (N3)', async () => {
    const { sessionIds: [sessionId] } = await makePaidSeries({ startDate: inDays(5) })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    const [p] = await db.query<{ id: string; intent: string }>(`SELECT id, payment_intent_id AS intent FROM payments WHERE booking_id = $1`, [booked.booking.id])
    const processor = await getProcessor()
    const refund = vi.spyOn(processor, 'refund')
    await applyProcessorEvent(db, 'evt_dashboard', { type: 'payment.refunded', paymentIntentId: p.intent, refundedCents: 1_500 }, 'stripe')
    const [row] = await db.query<{ refund_requested_cents: number; refunded_cents: number }>(`SELECT refund_requested_cents, refunded_cents FROM payments WHERE id = $1`, [p.id])
    expect(row).toEqual({ refund_requested_cents: 1_500, refunded_cents: 1_500 })
    await executeRefunds(db, [p.id])
    expect(refund).not.toHaveBeenCalled()
  })
})
