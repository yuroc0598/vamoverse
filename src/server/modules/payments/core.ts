import { paymentsMode } from '../../config'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { logger } from '@/lib/logger'
import { processingFeeCents } from '@/lib/fees'
import { effectivePlan, platformFeeCents, type PlanId } from './plans'
import { getProcessor, type ChargeResult } from './processor'

type PaymentPurpose = 'booking' | 'package' | 'late_cancel_fee' | 'no_show_fee' | 'card_setup' | 'event'

export interface Payment {
  id: string
  providerId: string
  payerUserId: string
  purpose: PaymentPurpose
  bookingId: string | null
  packagePurchaseId: string | null
  registrationId: string | null
  amountCents: number
  processingFeeCents: number
  totalCents: number
  platformFeeCents: number
  refundRequestedCents: number
  refundedCents: number
  feeRefundRequestedCents: number
  processingFeeRefundedCents: number
  mode: 'checkout' | 'off_session'
  paymentMethodId: string | null
  attempts: number
  status: 'pending' | 'succeeded' | 'failed' | 'canceled' | 'refunded' | 'partially_refunded' | 'disputed'
  checkoutUrl: string | null
  paymentIntentId: string | null
  failureMessage: string | null
  createdAt: Date
}

export const PAYMENT_COLUMNS = `p.id, p.provider_id AS "providerId", p.payer_user_id AS "payerUserId", p.purpose,
  p.booking_id AS "bookingId", p.package_purchase_id AS "packagePurchaseId", p.registration_id AS "registrationId", p.amount_cents AS "amountCents",
  p.processing_fee_cents AS "processingFeeCents", p.amount_cents + p.processing_fee_cents AS "totalCents",
  p.platform_fee_cents AS "platformFeeCents", p.refund_requested_cents AS "refundRequestedCents",
  p.refunded_cents AS "refundedCents", p.fee_refund_requested_cents AS "feeRefundRequestedCents", p.fee_refunded_cents AS "processingFeeRefundedCents", p.mode, p.payment_method_id AS "paymentMethodId", p.attempts, p.status,
  p.checkout_url AS "checkoutUrl", p.payment_intent_id AS "paymentIntentId", p.failure_message AS "failureMessage",
  p.created_at AS "createdAt"`

export async function getPayment(db: Db, paymentId: string, opts: { forUpdate?: boolean } = {}): Promise<Payment | null> {
  return maybeOne<Payment>(db, `SELECT ${PAYMENT_COLUMNS} FROM payments p WHERE p.id = $1${opts.forUpdate ? ' FOR UPDATE' : ''}`, [paymentId])
}

async function providerPlan(db: Db, providerId: string): Promise<{ plan: PlanId; accountId: string | null; chargesEnabled: boolean }> {
  const row = await maybeOne<{ plan: PlanId; planStatus: string | null; accountId: string | null; chargesEnabled: boolean }>(db,
    `SELECT plan, plan_status AS "planStatus", stripe_account_id AS "accountId", charges_enabled AS "chargesEnabled" FROM providers WHERE id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  return { plan: effectivePlan(row), accountId: row.accountId, chargesEnabled: row.chargesEnabled }
}

interface NewPayment {
  providerId: string
  payerUserId: string
  purpose: PaymentPurpose
  amountCents: number
  bookingId?: string | null
  packagePurchaseId?: string | null
  registrationId?: string | null
  processingFeeCents?: number
  orderId?: string | null
}

type Plan = Awaited<ReturnType<typeof providerPlan>>

const canCollect = (provider: Plan) => provider.chargesEnabled && Boolean(provider.accountId)

async function insertPayment(db: Db, p: NewPayment, provider: Plan, mode: 'checkout' | 'off_session', paymentMethodId: string | null): Promise<string> {
  const id = newId('pay')
  await db.query(
    `INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, package_purchase_id, amount_cents,
       platform_fee_cents, mode, payment_method_id, status, processor, idempotency_key, registration_id, processing_fee_cents, order_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',$11,$1,$12,$13,$14)`,
    [id, p.providerId, p.payerUserId, p.purpose, p.bookingId ?? null, p.packagePurchaseId ?? null, p.amountCents,
      platformFeeCents(provider.plan, p.amountCents), mode, paymentMethodId, paymentsMode(), p.registrationId ?? null,
      p.processingFeeCents ?? processingFeeCents(p.amountCents), p.orderId ?? null])
  return id
}

export async function createCheckoutPayment(db: Db, p: NewPayment): Promise<string> {
  const provider = await providerPlan(db, p.providerId)
  if (!canCollect(provider)) throw fail.paymentRequired('This coach isn’t set up to take card payments right now.')
  return insertPayment(db, p, provider, 'checkout', null)
}

export async function defaultPaymentMethod(db: Db, userId: string): Promise<{ id: string; brand: string | null; last4: string | null } | null> {
  return maybeOne(db, `SELECT id, brand, last4 FROM payment_methods WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC LIMIT 1`, [userId])
}

type OffSessionOutcome = { paymentId: string; deferred: boolean } | { blocked: 'no_card' }

export async function createOffSessionPayment(db: Db, p: NewPayment): Promise<OffSessionOutcome> {
  const card = await defaultPaymentMethod(db, p.payerUserId)
  if (!card) return { blocked: 'no_card' }
  const provider = await providerPlan(db, p.providerId)
  return { paymentId: await insertPayment(db, p, provider, 'off_session', card.id), deferred: !canCollect(provider) }
}

export async function saveCard(db: Db, userId: string, card: { id: string; brand: string | null; last4: string | null }): Promise<void> {
  await db.query(`UPDATE payment_methods SET is_default = false WHERE user_id = $1`, [userId])
  await db.query(
    `INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ($1, $2, $3, $4, $5, true)
     ON CONFLICT (id) DO UPDATE SET is_default = true`,
    [card.id, userId, paymentsMode(), card.brand, card.last4])
}

export async function customerFor(db: Db, userId: string): Promise<string> {
  const user = await maybeOne<{ id: string; email: string | null; phone: string | null; name: string; customerId: string | null }>(db,
    `SELECT id, email, phone, display_name AS name, stripe_customer_id AS "customerId" FROM users WHERE id = $1`, [userId])
  if (!user) throw fail.notFound('Account')
  const customerId = await (await getProcessor()).ensureCustomer(user)
  if (customerId !== user.customerId) await db.query(`UPDATE users SET stripe_customer_id = $2 WHERE id = $1`, [userId, customerId])
  return customerId
}

export async function openCheckout(db: Db, paymentId: string, opts: { description: string; successUrl: string; cancelUrl: string; expiresAt: Date; items?: { paymentId: string; name: string }[] }): Promise<string> {
  const payment = await getPayment(db, paymentId)
  if (!payment || payment.mode !== 'checkout') throw fail.notFound('Payment')
  if (payment.checkoutUrl) return payment.checkoutUrl
  const provider = await providerPlan(db, payment.providerId)
  const group = opts.items?.length ? await db.query<Payment>(`SELECT ${PAYMENT_COLUMNS} FROM payments p WHERE p.id = ANY($1)`, [opts.items.map((i) => i.paymentId)]) : [payment]
  const sum = (f: (p: Payment) => number) => group.reduce((n, p) => n + f(p), 0)
  const session = await (await getProcessor()).createCheckout({
    paymentId, mode: payment.purpose === 'card_setup' ? 'setup' : 'payment', customerId: await customerFor(db, payment.payerUserId),
    description: opts.description, amountCents: sum((p) => p.amountCents), processingFeeCents: sum((p) => p.processingFeeCents), platformFeeCents: sum((p) => p.platformFeeCents),
    items: opts.items?.map((i) => ({ name: i.name, amountCents: group.find((p) => p.id === i.paymentId)!.amountCents })),
    destinationAccountId: provider.accountId!, successUrl: opts.successUrl, cancelUrl: opts.cancelUrl, expiresAt: opts.expiresAt,
  })
  await db.query(`UPDATE payments SET checkout_session_id = $2, checkout_url = $3, updated_at = now() WHERE id = $1`, [paymentId, session.id, session.url])
  if (opts.items?.length) {
    await db.query(`UPDATE payments SET checkout_lead_id = $1, checkout_url = $2, updated_at = now() WHERE id = ANY($3)`, [paymentId, session.url, opts.items.map((i) => i.paymentId)])
  }
  return session.url
}

export async function cancelOpenCheckouts(t: Db, target: { bookingId: string } | { registrationId: string }): Promise<string[]> {
  const [column, table, id] = 'bookingId' in target ? ['booking_id', 'bookings', target.bookingId] : ['registration_id', 'event_registrations', target.registrationId]
  const rows = await t.query<{ id: string }>(
    `WITH hit AS (
       UPDATE payments p SET status = 'canceled', updated_at = now()
       WHERE p.status = 'pending' AND p.mode = 'checkout'
         AND (p.${column} = $1 OR p.order_id = (SELECT order_id FROM ${table} WHERE id = $1))
       RETURNING COALESCE(p.checkout_lead_id, p.id) AS lead)
     SELECT DISTINCT l.checkout_session_id AS id FROM hit JOIN payments l ON l.id = hit.lead WHERE l.checkout_session_id IS NOT NULL`, [id])
  return rows.map((r) => r.id)
}

export async function closeCheckouts(db: Db, target: { bookingId: string } | { registrationId: string } | { orderId: string }): Promise<void> {
  let member: { bookingId: string } | { registrationId: string } | null = 'orderId' in target ? null : target
  if ('orderId' in target) {
    const b = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE order_id = $1 LIMIT 1`, [target.orderId])
    const r = b.length ? [] : await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE order_id = $1 LIMIT 1`, [target.orderId])
    member = b.length ? { bookingId: b[0].id } : r.length ? { registrationId: r[0].id } : null
  }
  if (!member) return
  const found = member
  await expireCheckouts(await tx((t) => cancelOpenCheckouts(t, found)))
}

export async function expireCheckouts(sessionIds: string[]): Promise<void> {
  const processor = await getProcessor()
  for (const id of new Set(sessionIds)) {
    try {
      await processor.expireCheckout(id)
    } catch (error) {
      logger.error('payments.expire_checkout_failed', { error, sessionId: id })
    }
  }
}

export async function requestRefund(db: Db, paymentId: string, amountCents: number, opts: { withFee: boolean }): Promise<number> {
  if (amountCents <= 0) return 0
  const [row] = await db.query<{ added: number }>(
    `WITH old AS (SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE id = $1)
     UPDATE payments p SET refund_requested_cents = LEAST(p.amount_cents, p.refund_requested_cents + $2),
       fee_refund_requested_cents = CASE WHEN $3::boolean AND p.amount_cents > 0
         THEN LEAST(p.processing_fee_cents, p.fee_refund_requested_cents + round(p.processing_fee_cents::numeric * LEAST($2, p.amount_cents) / p.amount_cents)::int)
         ELSE p.fee_refund_requested_cents END,
       updated_at = now()
     FROM old WHERE p.id = $1
     RETURNING (p.refund_requested_cents - old.r + p.fee_refund_requested_cents - old.f)::int AS added`,
    [paymentId, amountCents, opts.withFee])
  return row?.added ?? 0
}

export async function bookingPayment(db: Db, bookingId: string): Promise<Payment | null> {
  return maybeOne<Payment>(db,
    `SELECT ${PAYMENT_COLUMNS} FROM payments p WHERE p.booking_id = $1 AND p.purpose = 'booking'
       AND p.status IN ('succeeded','partially_refunded') ORDER BY p.created_at DESC LIMIT 1`, [bookingId])
}

const COACH_SHARE_SQL = `refund_requested_cents - CASE WHEN amount_cents > 0 THEN round(platform_fee_cents::numeric * refund_requested_cents / amount_cents)::int ELSE 0 END`

interface RefundRow { id: string; intent: string | null; requested: number; refunded: number; feeRequested: number; feeRefunded: number; coachShare: number; reversed: number }

const REFUND_ROW = `SELECT id, payment_intent_id AS intent, refund_requested_cents AS requested, refunded_cents AS refunded,
  fee_refund_requested_cents AS "feeRequested", fee_refunded_cents AS "feeRefunded", ${COACH_SHARE_SQL} AS "coachShare", reversed_cents AS reversed FROM payments`

async function settleRefund(t: Db, id: string): Promise<boolean> {
  const intent = (await maybeOne<{ intent: string | null }>(t, `SELECT payment_intent_id AS intent FROM payments WHERE id = $1`, [id]))?.intent
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`payment-refund:${intent ?? id}`])
  const p = await maybeOne<RefundRow>(t, `${REFUND_ROW} WHERE id = $1`, [id])
  if (!p) return false
  const shared = p.intent ? await t.query<RefundRow>(`${REFUND_ROW} WHERE payment_intent_id = $1`, [p.intent]) : [p]
  const total = (f: (r: RefundRow) => number) => shared.reduce((n, r) => n + f(r), 0)
  const processor = await getProcessor()
  let refunded = false
  if (p.requested + p.feeRequested > p.refunded + p.feeRefunded) {
    try {
      if (p.intent) await processor.refund(p.intent, total((r) => Math.max(r.requested + r.feeRequested, r.refunded + r.feeRefunded)), p.id)
    } catch (error) {
      logger.error('payments.refund_failed', { paymentId: p.id, error })
      return false
    }
    await recordRefund(t, p.id, p.requested, p.feeRequested, 'app')
    refunded = true
  }
  if (p.coachShare > p.reversed) {
    try {
      if (p.intent) await processor.reverseTransfer(p.intent, total((r) => Math.max(r.coachShare, r.reversed)), p.id)
      await t.query(`UPDATE payments SET reversed_cents = GREATEST(reversed_cents, $2), updated_at = now() WHERE id = $1`, [p.id, p.coachShare])
    } catch (error) {
      logger.error('payments.reversal_failed', { paymentId: p.id, error })
    }
  }
  return refunded
}

export async function executeRefunds(db: Db, paymentIds?: string[]): Promise<number> {
  const due = await db.query<{ id: string }>(
    `SELECT id FROM payments WHERE (refund_requested_cents > refunded_cents OR fee_refund_requested_cents > fee_refunded_cents OR ${COACH_SHARE_SQL} > reversed_cents)
       AND status IN ('succeeded','partially_refunded','refunded') ${paymentIds ? 'AND id = ANY($1)' : ''} LIMIT 100`, paymentIds ? [paymentIds] : [])
  let done = 0
  for (const { id } of due) {
    try {
      if (await tx((t) => settleRefund(t, id))) done++
    } catch (error) {
      logger.error('payments.refund_failed', { paymentId: id, error })
    }
  }
  return done
}

const platformFeeShare = (platformFee: number, amount: number, refundedCents: number) => (amount ? Math.round((platformFee * refundedCents) / amount) : 0)

export async function recordRefund(t: Db, paymentId: string, priceTotal: number, feeTotal: number, source: 'app' | 'processor'): Promise<number> {
  const row = await maybeOne<{ refunded: number; feeRefunded: number; amount: number; processingFee: number; fee: number }>(t,
    `SELECT refunded_cents AS refunded, fee_refunded_cents AS "feeRefunded", amount_cents AS amount, processing_fee_cents AS "processingFee",
       platform_fee_cents AS fee FROM payments WHERE id = $1 FOR UPDATE`, [paymentId])
  if (!row) return 0
  const total = Math.max(row.refunded, Math.min(priceTotal, row.amount))
  const feeDone = Math.max(row.feeRefunded, Math.min(feeTotal, row.processingFee))
  const delta = total - row.refunded
  const feeDelta = feeDone - row.feeRefunded
  if (delta <= 0 && feeDelta <= 0) return 0
  await t.query(
    `UPDATE payments SET refunded_cents = $2, refund_requested_cents = GREATEST(refund_requested_cents, $2),
       fee_refunded_cents = $3, fee_refund_requested_cents = GREATEST(fee_refund_requested_cents, $3),
       status = CASE WHEN $2 >= amount_cents THEN 'refunded' ELSE 'partially_refunded' END, updated_at = now() WHERE id = $1`,
    [paymentId, total, feeDone])
  await t.query(
    `INSERT INTO payment_refunds (id, payment_id, amount_cents, platform_fee_refunded_cents, processing_fee_cents, source) VALUES ($1, $2, $3, $4, $5, $6)`,
    [newId('rfd'), paymentId, delta, platformFeeShare(row.fee, row.amount, total) - platformFeeShare(row.fee, row.amount, row.refunded), feeDelta, source])
  return delta
}

export function splitRefundedTotal(p: Pick<Payment, 'amountCents' | 'processingFeeCents' | 'refundRequestedCents' | 'feeRefundRequestedCents'>, refundedTotal: number): { price: number; fee: number } {
  const fromApp = Math.min(refundedTotal, p.refundRequestedCents + p.feeRefundRequestedCents)
  const appPrice = Math.min(fromApp, p.refundRequestedCents)
  const extra = refundedTotal - fromApp
  const extraPrice = Math.min(extra, p.amountCents - appPrice)
  return { price: appPrice + extraPrice, fee: Math.min(p.processingFeeCents, fromApp - appPrice + extra - extraPrice) }
}

const MAX_CHARGE_ATTEMPTS = 3

export async function refundLateCharge(t: Db, paymentId: string, paymentIntentId: string | null): Promise<boolean> {
  const rows = await t.query(
    `UPDATE payments SET status = 'succeeded', paid_at = COALESCE(paid_at, now()), payment_intent_id = COALESCE($2, payment_intent_id),
       refund_requested_cents = amount_cents,
       fee_refund_requested_cents = processing_fee_cents, failure_message = NULL, updated_at = now() WHERE id = $1 AND status = 'canceled' RETURNING id`, [paymentId, paymentIntentId])
  return rows.length > 0
}

export type ChargeOutcomeHandler = (t: Db, payment: Payment, result: ChargeResult) => Promise<void>

export async function lockTargetFirst(t: Db, payment: Pick<Payment, 'providerId' | 'bookingId' | 'registrationId'>): Promise<void> {
  if (payment.bookingId) {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [payment.providerId])
    await t.query(`SELECT 1 FROM sessions WHERE id = (SELECT session_id FROM bookings WHERE id = $1) FOR UPDATE`, [payment.bookingId])
    await t.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [payment.bookingId])
  } else if (payment.registrationId) {
    await t.query(`SELECT 1 FROM events WHERE id = (SELECT event_id FROM event_registrations WHERE id = $1) FOR UPDATE`, [payment.registrationId])
    await t.query(`SELECT 1 FROM event_registrations WHERE id = $1 FOR UPDATE`, [payment.registrationId])
  }
}

export async function chargePendingOffSession(db: Db, onOutcome: ChargeOutcomeHandler, paymentIds?: string[]): Promise<number> {
  const pending = await db.query<Payment & { accountId: string }>(
    `SELECT ${PAYMENT_COLUMNS}, pr.stripe_account_id AS "accountId" FROM payments p JOIN providers pr ON pr.id = p.provider_id
     WHERE p.mode = 'off_session' AND p.status = 'pending' AND p.attempts < $1
       AND pr.charges_enabled AND pr.stripe_account_id IS NOT NULL ${paymentIds ? 'AND p.id = ANY($2)' : ''}
     ORDER BY p.created_at LIMIT 100`, paymentIds ? [MAX_CHARGE_ATTEMPTS, paymentIds] : [MAX_CHARGE_ATTEMPTS])
  let settled = 0
  for (const payment of pending) {
    const claimed = await db.query(`UPDATE payments SET attempts = attempts + 1 WHERE id = $1 AND status = 'pending' AND attempts = $2 RETURNING id`, [payment.id, payment.attempts])
    if (!claimed.length) continue
    let result: ChargeResult
    try {
      result = await (await getProcessor()).chargeOffSession({
        paymentId: payment.id, customerId: await customerFor(db, payment.payerUserId), paymentMethodId: payment.paymentMethodId!,
        description: payment.purpose.replace(/_/g, ' '), amountCents: payment.amountCents, processingFeeCents: payment.processingFeeCents,
        platformFeeCents: payment.platformFeeCents, destinationAccountId: payment.accountId,
      })
    } catch (error) {
      logger.error('payments.charge_error', { paymentId: payment.id, attempt: payment.attempts + 1, error })
      if (payment.attempts + 1 < MAX_CHARGE_ATTEMPTS) continue
      result = { ok: false, message: 'We couldn’t reach the card processor. Please check your card.' }
    }
    const refundWaived = await tx(async (t) => {
      await lockTargetFirst(t, payment)
      const applied = await t.query(
        `UPDATE payments SET status = $2, paid_at = CASE WHEN $2 = 'succeeded' THEN now() END,
           payment_intent_id = COALESCE($3, payment_intent_id), failure_message = $4, updated_at = now()
         WHERE id = $1 AND status = 'pending' RETURNING id`,
        [payment.id, result.ok ? 'succeeded' : 'failed', result.paymentIntentId ?? null, result.ok ? null : result.message])
      if (applied.length) {
        await onOutcome(t, payment, result)
        return false
      }
      return result.ok && refundLateCharge(t, payment.id, result.paymentIntentId ?? null)
    })
    if (refundWaived) await executeRefunds(db, [payment.id])
    settled++
  }
  return settled
}
