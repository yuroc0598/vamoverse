import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { getProcessor } from './processor'
import { applyAccountStatus } from './settlement'
import { customerFor, PAYMENT_COLUMNS, type Payment } from './core'
import { canRemind, listOwed } from '../bookings/owed'
import { sentClaimOf, unclaimed, type SentClaim } from './direct'
import { listToRefund, type ToRefund } from './refunds-due'
import { listOwedRegistrations, type OwedRegistration } from '../events/signups'

async function providerRow(db: Db, providerId: string) {
  const row = await maybeOne<{ accountId: string | null; email: string | null; userId: string }>(db,
    `SELECT pr.stripe_account_id AS "accountId", u.email, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  return row
}

export async function startPayoutOnboarding(db: Db, providerId: string): Promise<string> {
  const processor = await getProcessor()
  const row = await providerRow(db, providerId)
  let accountId = row.accountId
  if (!accountId) {
    accountId = await processor.createConnectedAccount({ id: providerId, email: row.email })
    await db.query(`UPDATE providers SET stripe_account_id = $2 WHERE id = $1 AND stripe_account_id IS NULL`, [providerId, accountId])
  }
  return processor.onboardingLink(accountId, providerId)
}

export async function refreshPayoutStatus(db: Db, providerId: string): Promise<{ chargesEnabled: boolean; payoutsEnabled: boolean }> {
  const row = await providerRow(db, providerId)
  if (!row.accountId) return { chargesEnabled: false, payoutsEnabled: false }
  const status = await (await getProcessor()).accountStatus(row.accountId)
  await applyAccountStatus(db, row.accountId, status.chargesEnabled, status.payoutsEnabled)
  return status
}

async function providerCustomer(db: Db, providerId: string): Promise<string> {
  return customerFor(db, (await providerRow(db, providerId)).userId)
}

export async function startProSubscription(db: Db, providerId: string): Promise<string> {
  return (await getProcessor()).subscriptionCheckout({ providerId, customerId: await providerCustomer(db, providerId) })
}

export async function billingPortal(db: Db, providerId: string): Promise<string> {
  return (await getProcessor()).billingPortal(await providerCustomer(db, providerId), providerId)
}

export interface MoneySummary {
  collectedCents: number
  refundedCents: number
  feesCents: number
  processingFeesCents: number
  owedCents: number
  owed: {
    bookingId: string; sessionId: string; playerName: string; sessionTitle: string; startsAt: Date
    amountCents: number
    payMethod: string | null; paymentStatus: string
    lastRemindedAt: Date | null; remindersSent: number
    canRemind: boolean
    canPayByCard: boolean
    sentClaim: SentClaim | null
    actions: { notReceived: boolean; markPaid: boolean }
  }[]
  recent: (Payment & { payerName: string })[]
  owedEvents: OwedRegistration[]
  toRefund: ToRefund[]
  refundedDirectCents: number
}

export async function moneySummary(db: Db, providerId: string, days = 30): Promise<MoneySummary> {
  const totals = await maybeOne<{ collected: number; refunded: number; fees: number; processingFees: number }>(db,
    `SELECT COALESCE(sum(amount_cents), 0)::int AS collected, COALESCE(sum(refunded_cents), 0)::int AS refunded,
       COALESCE(sum(platform_fee_cents), 0)::int AS fees, COALESCE(sum(processing_fee_cents - fee_refunded_cents), 0)::int AS "processingFees"
     FROM payments WHERE provider_id = $1 AND status IN ('succeeded','partially_refunded','refunded','disputed')
       AND created_at > now() - make_interval(days => $2)`, [providerId, days])
  const owed = (await listOwed(db, providerId)).map((o) => {
    const sentClaim = o.playerOwes ? sentClaimOf(o) : null
    return {
      bookingId: o.bookingId, sessionId: o.sessionId, playerName: o.playerName, sessionTitle: o.sessionTitle, startsAt: o.startsAt, amountCents: unclaimed(o.amountCents, sentClaim),
      payMethod: o.payMethod, paymentStatus: o.paymentStatus, lastRemindedAt: o.lastRemindedAt, remindersSent: o.remindersSent,
      canRemind: canRemind(o), canPayByCard: o.canPayByCard, sentClaim,
      actions: { notReceived: Boolean(sentClaim), markPaid: true },
    }
  })
  const recent = await db.query<Payment & { payerName: string }>(
    `SELECT ${PAYMENT_COLUMNS}, u.display_name AS "payerName" FROM payments p JOIN users u ON u.id = p.payer_user_id
     WHERE p.provider_id = $1 AND p.status <> 'pending' AND p.purpose <> 'card_setup' ORDER BY p.created_at DESC LIMIT 50`, [providerId])
  const owedEvents = await listOwedRegistrations(db, providerId)
  const toRefund = await listToRefund(db, providerId)
  const direct = await maybeOne<{ n: number }>(db, `SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM refunds_due WHERE provider_id = $1 AND sent_at > now() - make_interval(days => $2)`, [providerId, days])
  return {
    collectedCents: totals!.collected, refundedCents: totals!.refunded, feesCents: totals!.fees, processingFeesCents: totals!.processingFees,
    owedCents: owed.reduce((sum, o) => sum + o.amountCents, 0) + owedEvents.reduce((sum, o) => sum + o.amountCents, 0), owed, recent, owedEvents, toRefund, refundedDirectCents: direct?.n ?? 0,
  }
}

export async function listMyPayments(db: Db, actor: Actor): Promise<(Payment & { providerName: string })[]> {
  return db.query<Payment & { providerName: string }>(
    `SELECT ${PAYMENT_COLUMNS}, u.display_name AS "providerName" FROM payments p
     JOIN providers pr ON pr.id = p.provider_id JOIN users u ON u.id = pr.user_id
     WHERE p.payer_user_id = $1 AND p.status <> 'pending' AND p.purpose <> 'card_setup' ORDER BY p.created_at DESC LIMIT 100`, [actor.userId])
}
