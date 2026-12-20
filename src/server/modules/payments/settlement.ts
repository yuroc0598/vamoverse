import { logger } from '@/lib/logger'
import { formatMoney } from '@/lib/format'
import { maybeOne, tx, type Db } from '../../db'
import { chargeDayBefore, lockSession, onBookingOrderPaid, onBookingPaid, onChargeResult, type Effects } from '../bookings/engine'
import { forEachIsolated } from '../../isolate'
import { enqueue } from '../notifications/outbox'
import { activatePurchase } from '../packages/packages'
import { bookingSettlementHeld } from '../clients/block-reviews'
import { onRegistrationOrderPaid, onRegistrationPaid } from '../events/registrations'
import { markGuardianVerified } from '../users/guardians'
import { CLEAR_CLAIM } from './direct'
import { chargePendingOffSession, executeRefunds, expireCheckouts, getPayment, lockTargetFirst, PAYMENT_COLUMNS, recordRefund, refundLateCharge, saveCard, splitRefundedTotal, type Payment } from './core'
import { getProcessor, type CardDetails, type ProcessorEvent } from './processor'
import { recordCharge, recordProcessorEvent } from '../../activity/payments'

export async function runEffects(db: Db, effects: Effects): Promise<void> {
  try {
    if (effects.refunds.length) await executeRefunds(db, effects.refunds)
    if (effects.charges.length) await processCharges(db, effects.charges)
  } catch (error) {
    logger.error('payments.effects_failed', { error, effects })
  }
  if (effects.dayBeforeBookingIds?.length) {
    try {
      const { charges } = await chargeDayBefore(db, [...new Set(effects.dayBeforeBookingIds)])
      await forEachIsolated(charges, 'payments.weekly_charge_failed', (id) => id, async (id) => { await processCharges(db, [id]) })
    } catch (error) {
      logger.error('payments.weekly_charges_failed', { error })
    }
  }
  if (effects.checkouts?.length) await expireCheckouts(effects.checkouts)
}

async function processCharges(db: Db, paymentIds?: string[]): Promise<number> {
  const outcomes: { payment: Payment; ok: boolean }[] = []
  const settled = await chargePendingOffSession(db, async (t, payment, result) => {
    await applyChargeOutcome(t, payment, result.ok, result.ok ? null : result.message)
    outcomes.push({ payment, ok: result.ok })
  }, paymentIds)
  for (const { payment, ok } of outcomes) recordCharge(payment, ok)
  return settled
}

async function applyChargeOutcome(t: Db, payment: Payment, ok: boolean, message: string | null): Promise<void> {
  await onChargeResult(t, payment, ok, message)
  if (ok) await markGuardianVerified(t, payment.payerUserId, payment.id)
}

export async function runPaymentJobs(db: Db): Promise<{ refunds: number; charges: number }> {
  return { refunds: await executeRefunds(db), charges: await processCharges(db) }
}

const STALE_CHECKOUT_HOURS = 24
const STALE_CHECKOUT_BATCH = 100

export async function recoverStaleCheckouts(db: Db): Promise<{ checked: number; expired: number; completed: number; kept: number; failed: number }> {
  const stale = await db.query<{ leadId: string; sessionId: string }>(
    `SELECT lead.id AS "leadId", lead.checkout_session_id AS "sessionId"
     FROM payments p JOIN payments lead ON lead.id = COALESCE(p.checkout_lead_id, p.id)
     WHERE p.status = 'pending' AND p.mode = 'checkout' AND p.purpose IN ('booking', 'late_cancel_fee', 'no_show_fee')
       AND p.created_at < now() - make_interval(hours => $1) AND lead.checkout_session_id IS NOT NULL
     GROUP BY lead.id, lead.checkout_session_id
     ORDER BY hashtext(lead.id || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24')), lead.id
     LIMIT $2`, [STALE_CHECKOUT_HOURS, STALE_CHECKOUT_BATCH])
  const processor = await getProcessor()
  const tally = { checked: stale.length, expired: 0, completed: 0, kept: 0, failed: 0 }
  tally.failed = await forEachIsolated(stale, 'payments.recover_checkout_failed', (c) => c.sessionId, async ({ leadId, sessionId }) => {
    const found = await processor.lookupCheckout(sessionId, leadId)
    if (found.state === 'expired') {
      await applyProcessorEvent(db, `recover_checkout:${sessionId}:expired`, { type: 'checkout.expired', paymentId: leadId }, processor.name)
      tally.expired++
    } else if (found.state === 'completed') {
      await applyProcessorEvent(db, `recover_checkout:${sessionId}:completed`, { type: 'checkout.completed', paymentId: leadId, paymentIntentId: found.paymentIntentId, card: found.card }, processor.name)
      tally.completed++
    } else {
      tally.kept++
    }
  })
  return tally
}

export async function settleCheckout(t: Db, paymentId: string, paymentIntentId: string | null, card: CardDetails | null): Promise<Effects | null> {
  const group = await t.query<{ id: string }>(`SELECT id FROM payments WHERE checkout_lead_id = $1`, [paymentId])
  if (group.length > 1) return settleOrderCheckout(t, group.map((g) => g.id), paymentIntentId, card)
  const target = await maybeOne<{ sessionId: string | null; eventId: string | null }>(t,
    `SELECT b.session_id AS "sessionId", r.event_id AS "eventId" FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id WHERE p.id = $1`, [paymentId])
  if (target?.sessionId) await lockSession(t, target.sessionId)
  if (target?.eventId) await t.query(`SELECT 1 FROM events WHERE id = $1 FOR UPDATE`, [target.eventId])
  const payment = await getPayment(t, paymentId, { forUpdate: true })
  if (!payment || (payment.status !== 'pending' && payment.status !== 'canceled')) return null
  // Build 84 block-review: never complete a held booking's capture — record
  // the external intent (durable across a long review with no redelivery)
  // and leave pending. Money-back paths below stay open: refunds are payouts.
  if ((payment.purpose === 'booking' || payment.purpose === 'late_cancel_fee' || payment.purpose === 'no_show_fee')
    && payment.bookingId && (await bookingSettlementHeld(t, payment.bookingId))) {
    if (paymentIntentId) await t.query(`UPDATE payments SET payment_intent_id = COALESCE(payment_intent_id, $2), updated_at = now() WHERE id = $1`, [paymentId, paymentIntentId])
    if (card) await saveCard(t, payment.payerUserId, card)
    return null
  }
  await t.query(`UPDATE payments SET status = 'succeeded', paid_at = now(), payment_intent_id = COALESCE($2, payment_intent_id), updated_at = now() WHERE id = $1`, [paymentId, paymentIntentId])
  if (card) await saveCard(t, payment.payerUserId, card)
  if (payment.amountCents > 0) await markGuardianVerified(t, payment.payerUserId, payment.id)
  switch (payment.purpose) {
    case 'booking':
    case 'late_cancel_fee':
    case 'no_show_fee':
      return onBookingPaid(t, payment, 'paid')
    case 'card_setup': return onBookingPaid(t, payment, 'card_saved')
    case 'event': return onRegistrationPaid(t, payment)
    case 'package':
      if (payment.packagePurchaseId) await activatePurchase(t, payment.packagePurchaseId)
      await enqueue(t, { userId: payment.payerUserId, kind: 'package.purchased', title: 'Package ready', body: `Your ${formatMoney(payment.amountCents)} package is active; credits apply automatically when you book.`, link: '/today' })
      return null
    default:
      return null
  }
}

async function expireCheckout(db: Db, paymentId: string): Promise<void> {
  await db.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE (id = $1 OR checkout_lead_id = $1) AND status = 'pending'`, [paymentId])
}

// Build 84 block-review: payout-on-resolution without redelivery or
// re-charge. The future authorized resolver runs this after
// resolveBlockReviews: pending captures with recorded intents complete
// against the stored intent (no new processor charge); off_session pendings
// without intents are picked up by the normal cron through the stable
// per-payment idempotency key.
export async function completeResolvedCaptures(t: Db, bookingIds: string[]): Promise<void> {
  if (!bookingIds.length) return
  const pend = await t.query<{ id: string; intent: string | null }>(
    `SELECT id, payment_intent_id AS intent FROM payments
     WHERE booking_id = ANY($1::text[]) AND status = 'pending' AND purpose IN ('booking', 'late_cancel_fee', 'no_show_fee')
     ORDER BY created_at, id`, [bookingIds])
  for (const p of pend) {
    if (p.intent) await settleCheckout(t, p.id, p.intent, null)
  }
}

async function settleOrderCheckout(t: Db, ids: string[], paymentIntentId: string | null, card: CardDetails | null): Promise<Effects | null> {
  const first = (await getPayment(t, ids[0]))!
  if (first.bookingId) {
    const session = await maybeOne<{ id: string }>(t, `SELECT session_id AS id FROM bookings WHERE id = $1`, [first.bookingId])
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [first.providerId])
    if (session) await lockSession(t, session.id)
  } else if (first.registrationId) {
    await t.query(`SELECT 1 FROM events WHERE id = (SELECT event_id FROM event_registrations WHERE id = $1) FOR UPDATE`, [first.registrationId])
  }
  const payments = (await t.query<Payment>(
    `SELECT ${PAYMENT_COLUMNS} FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id
     WHERE p.id = ANY($1) ORDER BY COALESCE(b.order_position, r.order_position), p.id FOR UPDATE OF p`, [ids]))
    .filter((p) => p.status === 'pending' || p.status === 'canceled')
  if (!payments.length) return null
  await t.query(`UPDATE payments SET status = 'succeeded', paid_at = now(), payment_intent_id = COALESCE($2, payment_intent_id), updated_at = now() WHERE id = ANY($1)`, [payments.map((p) => p.id), paymentIntentId])
  if (card) await saveCard(t, first.payerUserId, card)
  if (payments.some((p) => p.amountCents > 0)) await markGuardianVerified(t, first.payerUserId, first.id)
  return first.bookingId ? onBookingOrderPaid(t, payments, first.purpose === 'card_setup' ? 'card_saved' : 'paid') : onRegistrationOrderPaid(t, payments)
}

async function reconcileCharge(t: Db, paymentId: string, paymentIntentId: string): Promise<Effects | null> {
  const target = await getPayment(t, paymentId)
  if (target) await lockTargetFirst(t, target)
  const payment = await getPayment(t, paymentId, { forUpdate: true })
  if (!payment || payment.mode !== 'off_session') return null
  if (payment.status === 'canceled') {
    return (await refundLateCharge(t, paymentId, paymentIntentId)) ? { refunds: [paymentId], charges: [] } : null
  }
  if (payment.status !== 'pending' && payment.status !== 'failed') return null
  // Build 84 block-review: never complete a held booking's capture — record
  // the intent and leave pending (post-resolve retry hits the processor
  // idempotency key, never a second charge). The processor-canceled
  // money-back path below stays open.
  if (payment.bookingId && (await bookingSettlementHeld(t, payment.bookingId))) {
    if (paymentIntentId) await t.query(`UPDATE payments SET payment_intent_id = COALESCE(payment_intent_id, $2), updated_at = now() WHERE id = $1`, [paymentId, paymentIntentId])
    return null
  }
  await t.query(`UPDATE payments SET status = 'succeeded', paid_at = now(), payment_intent_id = $2, failure_message = NULL, updated_at = now() WHERE id = $1`, [paymentId, paymentIntentId])
  await applyChargeOutcome(t, payment, true, null)
  return null
}

async function applyRefunded(db: Db, paymentIntentId: string, refundedCents: number): Promise<void> {
  const payments = await db.query<Payment>(`SELECT ${PAYMENT_COLUMNS} FROM payments p WHERE p.payment_intent_id = $1 ORDER BY p.created_at, p.id`, [paymentIntentId])
  const asked = payments.map((p) => p.refundRequestedCents + p.feeRefundRequestedCents)
  let fromApp = Math.min(refundedCents, asked.reduce((n, a) => n + a, 0))
  let extra = refundedCents - fromApp
  for (const [i, p] of payments.entries()) {
    const mine = Math.min(asked[i], fromApp)
    fromApp -= mine
    const more = Math.min(Math.max(0, p.totalCents - mine), extra)
    extra -= more
    const own = payments.length === 1 ? refundedCents : mine + more
    const { price, fee } = splitRefundedTotal(p, own)
    if (p.purpose === 'booking' && p.bookingId && price >= p.amountCents) {
      await db.query(`UPDATE bookings SET payment_status = 'refunded', ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1 AND payment_status <> 'refunded'`, [p.bookingId])
    }
    await recordRefund(db, p.id, price, fee, 'processor')
  }
}

async function applyDisputed(db: Db, paymentIntentId: string): Promise<void> {
  const rows = await db.query<{ providerUserId: string; amount: number }>(
    `UPDATE payments p SET status = 'disputed', disputed_at = COALESCE(p.disputed_at, now()), updated_at = now() FROM providers pr
     WHERE p.payment_intent_id = $1 AND pr.id = p.provider_id RETURNING pr.user_id AS "providerUserId", p.amount_cents AS amount`, [paymentIntentId])
  await db.query(`UPDATE bookings b SET payment_status = 'disputed', ${CLEAR_CLAIM}, updated_at = now() FROM payments p
     WHERE p.payment_intent_id = $1 AND b.id = p.booking_id`, [paymentIntentId])
  for (const r of rows) {
    await enqueue(db, { userId: r.providerUserId, kind: 'payment.disputed', title: 'A payment was disputed', body: `A player disputed a ${formatMoney(r.amount)} charge with their bank. Check Money for details.`, link: '/money' })
  }
}

export async function applyAccountStatus(db: Db, accountId: string, chargesEnabled: boolean, payoutsEnabled: boolean): Promise<void> {
  await db.query(`UPDATE providers SET charges_enabled = $2, payouts_enabled = $3, updated_at = now() WHERE stripe_account_id = $1`, [accountId, chargesEnabled, payoutsEnabled])
}

async function applySubscription(db: Db, e: Extract<ProcessorEvent, { type: 'subscription.updated' }>): Promise<void> {
  await db.query(
    `UPDATE providers SET plan = CASE WHEN $3 = 'canceled' THEN 'free' ELSE 'pro' END, plan_status = $3,
       stripe_subscription_id = $2, plan_period_end = $4, updated_at = now() WHERE id = $1`,
    [e.providerId, e.subscriptionId, e.status, e.periodEnd])
}

export async function applyProcessorEvent(db: Db, eventId: string, event: ProcessorEvent, source: 'stripe' | 'dev'): Promise<'processed' | 'duplicate'> {
  const outcome = await tx(async (t) => {
    const fresh = await t.query(`INSERT INTO processed_events (id, source) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id`, [eventId, source])
    if (!fresh.length) return { result: 'duplicate' as const, effects: null }
    let effects: Effects | null = null
    switch (event.type) {
      case 'checkout.completed': effects = await settleCheckout(t, event.paymentId, event.paymentIntentId, event.card); break
      case 'checkout.expired': await expireCheckout(t, event.paymentId); break
      case 'payment.succeeded': effects = await reconcileCharge(t, event.paymentId, event.paymentIntentId); break
      case 'payment.refunded': await applyRefunded(t, event.paymentIntentId, event.refundedCents); break
      case 'payment.disputed': await applyDisputed(t, event.paymentIntentId); break
      case 'account.updated': await applyAccountStatus(t, event.accountId, event.chargesEnabled, event.payoutsEnabled); break
      case 'subscription.updated': await applySubscription(t, event); break
      case 'ignored': break
    }
    return { result: 'processed' as const, effects }
  })
  if (outcome.result === 'processed') await recordProcessorEvent(db, eventId, event, source)
  if (outcome.effects) await runEffects(db, outcome.effects)
  return outcome.result
}
