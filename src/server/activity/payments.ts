import { logger } from '@/lib/logger'
import type { Db } from '../db'
import type { Payment } from '../modules/payments/core'
import type { ProcessorEvent } from '../modules/payments/processor'
import { activitySink } from './config'
import { recordEvent } from './record'

const NAMES: Partial<Record<ProcessorEvent['type'], string>> = {
  'checkout.completed': 'payment.card_paid',
  'payment.succeeded': 'payment.card_paid',
  'checkout.expired': 'payment.checkout_expired',
  'payment.refunded': 'payment.refunded',
  'payment.disputed': 'payment.disputed',
}

interface PaymentRow { id: string; userId: string; purpose: string; amountCents: number; bookingId: string | null; registrationId: string | null; packagePurchaseId: string | null }

export async function recordProcessorEvent(db: Db, eventId: string, event: ProcessorEvent, source: 'stripe' | 'dev'): Promise<void> {
  const name = NAMES[event.type]
  if (!name || activitySink() === 'off') return
  try {
    const byIntent = 'paymentIntentId' in event && !('paymentId' in event)
    const key = 'paymentId' in event ? event.paymentId : 'paymentIntentId' in event ? event.paymentIntentId : null
    if (!key) return
    const [p] = await db.query<PaymentRow>(
      `SELECT id, payer_user_id AS "userId", purpose, amount_cents AS "amountCents", booking_id AS "bookingId", registration_id AS "registrationId", package_purchase_id AS "packagePurchaseId"
         FROM payments WHERE ${byIntent ? 'payment_intent_id' : 'id'} = $1 ORDER BY created_at, id LIMIT 1`, [key])
    if (!p) return
    recordEvent({
      source, name, userId: p.userId, requestId: eventId, ok: true,
      props: { paymentId: p.id, purpose: p.purpose, amountCents: p.amountCents, bookingId: p.bookingId ?? undefined, registrationId: p.registrationId ?? undefined,
        packagePurchaseId: p.packagePurchaseId ?? undefined, refundedCents: event.type === 'payment.refunded' ? event.refundedCents : undefined },
    })
  } catch (error) {
    logger.warn('activity.payment_event_failed', { eventId, error })
  }
}

export function recordCharge(payment: Payment, ok: boolean): void {
  recordEvent({
    source: 'server', name: ok ? 'payment.charged' : 'payment.charge_failed', userId: payment.payerUserId, ok,
    props: { paymentId: payment.id, purpose: payment.purpose, amountCents: payment.amountCents, bookingId: payment.bookingId ?? undefined, registrationId: payment.registrationId ?? undefined },
  })
}
