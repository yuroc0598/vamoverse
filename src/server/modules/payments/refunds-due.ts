import { formatMoney, PAY_METHOD_LABELS, REFUND_REASON_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { DirectMethod } from '@/lib/pay-methods'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { claimKey, reverseReceipt } from './receipts'
import { openClaimCheck } from './claim-checks'

export type RefundTarget = { bookingId: string; registrationId?: never } | { registrationId: string; bookingId?: never }

export interface RefundDue { amountCents: number; method: DirectMethod; payeeName: string; confirm: string }

export interface RefundSent { amountCents: number; method: DirectMethod; payeeName: string; at: Date; text: string }

const SENT_BY = { venmo: 'by Venmo', zelle: 'by Zelle', cash: 'in cash' } as const

export const paidYouText = (playerName: string, method: string | null, cents?: number) =>
  `${playerName} paid you${cents ? ` ${formatMoney(cents)}` : ''}${method === 'venmo' || method === 'zelle' || method === 'cash' ? ` ${SENT_BY[method]}` : ''}`

const refundConfirmText = (playerName: string, cents: number, method: DirectMethod) => `Did you send ${playerName} ${formatMoney(cents)} ${SENT_BY[method]}?`

const refundRecordText = (cents: number, method: DirectMethod, at: Date, timeZone: string, sender: string | null = null) =>
  `${sender ? `${sender} sent your` : 'You sent'} ${formatMoney(cents)} back ${SENT_BY[method]} · ${formatDateTime(at, timeZone, { weekday: undefined, hour: undefined, minute: undefined })}`

export interface RefundSums { refundOpenCents: number; refundOpenMethod: DirectMethod | null; refundSentCents: number; refundSentMethod: DirectMethod | null; refundSentAt: Date | null }

export const refundSumsSql = (col: 'booking_id' | 'registration_id', ref: string) => `
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NULL)::int AS "refundOpenCents",
  (SELECT d.method FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NULL ORDER BY d.created_at, d.id LIMIT 1) AS "refundOpenMethod",
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NOT NULL)::int AS "refundSentCents",
  (SELECT d.method FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NOT NULL ORDER BY d.sent_at DESC, d.id DESC LIMIT 1) AS "refundSentMethod",
  (SELECT max(d.sent_at) FROM refunds_due d WHERE d.${col} = ${ref}) AS "refundSentAt"`

export function refundViews(s: RefundSums, ctx: { playerName: string; payeeName: string; timeZone: string; forPlayer?: boolean }): { refundDirect: RefundDue | null; refundSent: RefundSent | null } {
  return {
    refundDirect: s.refundOpenCents > 0 ? { amountCents: s.refundOpenCents, method: s.refundOpenMethod ?? 'cash', payeeName: ctx.payeeName, confirm: refundConfirmText(ctx.playerName, s.refundOpenCents, s.refundOpenMethod ?? 'cash') } : null,
    refundSent: s.refundSentCents > 0 && s.refundSentAt ? { amountCents: s.refundSentCents, method: s.refundSentMethod ?? 'cash', payeeName: ctx.payeeName, at: s.refundSentAt, text: refundRecordText(s.refundSentCents, s.refundSentMethod ?? 'cash', s.refundSentAt, ctx.timeZone, ctx.forPlayer ? ctx.payeeName : null) } : null,
  }
}

const where = (target: RefundTarget) => target.bookingId ? { col: 'booking_id', id: target.bookingId } : { col: 'registration_id', id: target.registrationId! }

export async function addRefundDue(t: Db, input: { providerId: string; target: RefundTarget; cents: number; method: DirectMethod; reason: string; fromClaim?: boolean; claim?: { at: Date | string; amountCents: number } | null }): Promise<void> {
  if (input.claim) {
    await openClaimCheck(t, { providerId: input.providerId, target: input.target, claimCents: input.claim.amountCents, method: input.method, claimedAt: input.claim.at, backCents: input.fromClaim ? input.cents : 0, reason: input.reason })
    if (input.fromClaim) return
  }
  if (input.cents <= 0) return
  const { col, id } = where(input.target)
  await t.query(`INSERT INTO refunds_due (id, provider_id, ${col}, amount_cents, method, reason, from_claim) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [newId('rfd'), input.providerId, id, input.cents, input.method, input.reason.slice(0, 200), Boolean(input.fromClaim)])
}

export async function voidClaimRefunds(t: Db, target: RefundTarget, claimAt: Date | string): Promise<void> {
  const { col, id } = where(target)
  await t.query(`UPDATE claim_checks SET got = false, answered_at = now() WHERE ${col} = $1 AND answered_at IS NULL`, [id])
  await t.query(`DELETE FROM refunds_due WHERE ${col} = $1 AND from_claim AND sent_at IS NULL`, [id])
  const keyed = await t.query<{ id: string }>(`SELECT id FROM outside_receipts WHERE claim_key = $1
    AND NOT EXISTS (SELECT 1 FROM refunds_due WHERE ${col} = $2 AND from_claim AND sent_at IS NOT NULL)`, [claimKey(target, claimAt), id])
  for (const r of keyed) await reverseReceipt(t, r.id)
}

export async function refundsFor(db: Db, target: RefundTarget, ctx: { playerName: string; payeeName: string; timeZone: string }): Promise<{ refundDirect: RefundDue | null; refundSent: RefundSent | null }> {
  const { col, id } = where(target)
  const sums = await maybeOne<RefundSums>(db, `SELECT ${refundSumsSql(col as 'booking_id' | 'registration_id', '$1')}`, [id])
  return refundViews(sums!, { ...ctx, forPlayer: true })
}

export async function markRefundSent(t: Db, target: RefundTarget, byUserId: string, refundId?: string): Promise<{ amountCents: number; method: DirectMethod; ids: string[] } | null> {
  const { col, id } = where(target)
  const rows = await t.query<{ id: string; amountCents: number; method: DirectMethod }>(
    `UPDATE refunds_due SET sent_at = now(), sent_by_user_id = $2, payer_ack_required = true
     WHERE ${col} = $1 AND sent_at IS NULL AND ($3::text IS NULL OR id = $3)
     RETURNING id, amount_cents AS "amountCents", method`, [id, byUserId, refundId ?? null])
  if (!rows.length) return null
  await t.query(`DELETE FROM notifications WHERE kind = 'payment.refund_directly' AND dedupe_key LIKE 'payment.refund_directly:%' AND position($1 in dedupe_key) > 0
    AND NOT EXISTS (SELECT 1 FROM refunds_due WHERE ${col} = $1 AND sent_at IS NULL)`, [id])
  return { amountCents: rows.reduce((s, r) => s + r.amountCents, 0), method: rows[0].method, ids: rows.map((r) => r.id).sort() }
}

export async function acknowledgeRefund(db: Db, payerId: string, refundId: string): Promise<{ acknowledged: true }> {
  const rows = await db.query<{ id: string }>(
    `WITH eligible AS (
       SELECT d.id FROM refunds_due d
       LEFT JOIN bookings b ON b.id = d.booking_id
       LEFT JOIN event_registrations r ON r.id = d.registration_id
       WHERE d.id = $1 AND d.sent_at IS NOT NULL AND d.payer_ack_required
         AND COALESCE(b.booked_by_user_id, r.booked_by_user_id) = $2
     ), acknowledged AS (
       UPDATE refunds_due d SET payer_acknowledged_at = clock_timestamp()
       FROM eligible e WHERE d.id = e.id AND d.payer_acknowledged_at IS NULL RETURNING d.id
     ) SELECT id FROM eligible`, [refundId, payerId])
  if (!rows.length) throw fail.notFound('Refund')
  return { acknowledged: true }
}

export function refundSentText(payeeName: string, amountCents: number, method: DirectMethod): string {
  return `${payeeName.trim().split(/\s+/)[0] || payeeName} sent your ${formatMoney(amountCents)} back${method === 'cash' ? ' in cash' : ` by ${PAY_METHOD_LABELS[method]}`}.`
}

export interface ToRefund {
  bookingId: string | null; registrationId: string | null; playerName: string; payerName: string; title: string; amountCents: number; method: DirectMethod; reasons: string[]; reasonText: string; since: Date; confirm: string
}

export async function listToRefund(db: Db, providerId: string): Promise<ToRefund[]> {
  const rows = await db.query<Omit<ToRefund, 'confirm' | 'payerName'> & { payerName: string | null }>(
    `SELECT d.booking_id AS "bookingId", d.registration_id AS "registrationId",
       COALESCE(b.player_name, r.player_name) AS "playerName", u.display_name AS "payerName", COALESCE(o.title, e.title) AS title,
       sum(d.amount_cents)::int AS "amountCents", (array_agg(d.method ORDER BY d.created_at))[1] AS method,
       array_agg(d.reason ORDER BY d.created_at) AS reasons, min(d.created_at) AS since
     FROM refunds_due d
     LEFT JOIN bookings b ON b.id = d.booking_id LEFT JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN event_registrations r ON r.id = d.registration_id LEFT JOIN events e ON e.id = r.event_id
     LEFT JOIN users u ON u.id = COALESCE(b.booked_by_user_id, r.booked_by_user_id)
     WHERE d.provider_id = $1 AND d.sent_at IS NULL
     GROUP BY d.booking_id, d.registration_id, b.player_name, r.player_name, u.display_name, o.title, e.title
     ORDER BY min(d.created_at)`, [providerId])
  return rows.map(({ payerName, ...r }) => ({
    ...r, payerName: payerName ?? r.playerName, confirm: refundConfirmText(payerName ?? r.playerName, r.amountCents, r.method),
    reasonText: [...new Set(r.reasons.map((x) => REFUND_REASON_COPY[x as keyof typeof REFUND_REASON_COPY] ?? x)), REFUND_REASON_COPY.toSend.replace('{amount}', formatMoney(r.amountCents)).replace('{how}', SENT_BY[r.method])].join(' · '),
  }))
}
