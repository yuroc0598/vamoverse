import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { DirectMethod } from '@/lib/pay-methods'
import { maybeOne, type Db } from '../../db'
import { newId } from '../../ids'

export type RefundTarget = { bookingId: string; registrationId?: never } | { registrationId: string; bookingId?: never }

export interface RefundDue { amountCents: number; method: DirectMethod; payeeName: string; confirm: string }

export interface RefundSent { amountCents: number; method: DirectMethod; payeeName: string; at: Date; text: string }

const SENT_BY = { venmo: 'by Venmo', zelle: 'by Zelle', cash: 'in cash' } as const

export const refundConfirmText = (playerName: string, cents: number, method: DirectMethod) => `Did you send ${playerName} ${formatMoney(cents)} ${SENT_BY[method]}?`

export const refundRecordText = (cents: number, method: DirectMethod, at: Date, timeZone: string) =>
  `Refund of ${formatMoney(cents)} sent ${SENT_BY[method]} · ${formatDateTime(at, timeZone, { weekday: undefined, hour: undefined, minute: undefined })}`

export interface RefundSums { refundOpenCents: number; refundOpenMethod: DirectMethod | null; refundSentCents: number; refundSentMethod: DirectMethod | null; refundSentAt: Date | null }

export const refundSumsSql = (col: 'booking_id' | 'registration_id', ref: string) => `
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NULL)::int AS "refundOpenCents",
  (SELECT d.method FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NULL ORDER BY d.created_at LIMIT 1) AS "refundOpenMethod",
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NOT NULL)::int AS "refundSentCents",
  (SELECT d.method FROM refunds_due d WHERE d.${col} = ${ref} AND d.sent_at IS NOT NULL ORDER BY d.sent_at DESC LIMIT 1) AS "refundSentMethod",
  (SELECT max(d.sent_at) FROM refunds_due d WHERE d.${col} = ${ref}) AS "refundSentAt"`

export function refundViews(s: RefundSums, ctx: { playerName: string; payeeName: string; timeZone: string }): { refundDirect: RefundDue | null; refundSent: RefundSent | null } {
  return {
    refundDirect: s.refundOpenCents > 0 ? { amountCents: s.refundOpenCents, method: s.refundOpenMethod ?? 'cash', payeeName: ctx.payeeName, confirm: refundConfirmText(ctx.playerName, s.refundOpenCents, s.refundOpenMethod ?? 'cash') } : null,
    refundSent: s.refundSentCents > 0 && s.refundSentAt ? { amountCents: s.refundSentCents, method: s.refundSentMethod ?? 'cash', payeeName: ctx.payeeName, at: s.refundSentAt, text: refundRecordText(s.refundSentCents, s.refundSentMethod ?? 'cash', s.refundSentAt, ctx.timeZone) } : null,
  }
}

const where = (target: RefundTarget) => target.bookingId ? { col: 'booking_id', id: target.bookingId } : { col: 'registration_id', id: target.registrationId! }

export async function addRefundDue(t: Db, input: { providerId: string; target: RefundTarget; cents: number; method: DirectMethod; reason: string; fromClaim?: boolean }): Promise<void> {
  if (input.cents <= 0) return
  const { col, id } = where(input.target)
  await t.query(`INSERT INTO refunds_due (id, provider_id, ${col}, amount_cents, method, reason, from_claim) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [newId('rfd'), input.providerId, id, input.cents, input.method, input.reason.slice(0, 200), Boolean(input.fromClaim)])
}

export async function voidClaimRefunds(t: Db, target: RefundTarget): Promise<void> {
  const { col, id } = where(target)
  await t.query(`DELETE FROM refunds_due WHERE ${col} = $1 AND from_claim AND sent_at IS NULL`, [id])
}

export async function refundsFor(db: Db, target: RefundTarget, ctx: { playerName: string; payeeName: string; timeZone: string }): Promise<{ refundDirect: RefundDue | null; refundSent: RefundSent | null }> {
  const { col, id } = where(target)
  const sums = await maybeOne<RefundSums>(db, `SELECT ${refundSumsSql(col as 'booking_id' | 'registration_id', '$1')}`, [id])
  return refundViews(sums!, ctx)
}

export async function markRefundSent(t: Db, target: RefundTarget, byUserId: string): Promise<{ amountCents: number; method: DirectMethod; ids: string[] } | null> {
  const { col, id } = where(target)
  const rows = await t.query<{ id: string; amountCents: number; method: DirectMethod }>(
    `UPDATE refunds_due SET sent_at = now(), sent_by_user_id = $2 WHERE ${col} = $1 AND sent_at IS NULL
     RETURNING id, amount_cents AS "amountCents", method`, [id, byUserId])
  if (!rows.length) return null
  return { amountCents: rows.reduce((s, r) => s + r.amountCents, 0), method: rows[0].method, ids: rows.map((r) => r.id).sort() }
}

export function refundSentText(payeeName: string, amountCents: number, method: DirectMethod): string {
  return `${payeeName} says they sent your ${formatMoney(amountCents)} back${method === 'cash' ? ' in cash' : ` by ${PAY_METHOD_LABELS[method]}`}`
}

export interface ToRefund {
  bookingId: string | null; registrationId: string | null; playerName: string; title: string; amountCents: number; method: DirectMethod; reasons: string[]; since: Date; confirm: string
}

export async function listToRefund(db: Db, providerId: string): Promise<ToRefund[]> {
  const rows = await db.query<Omit<ToRefund, 'confirm'>>(
    `SELECT d.booking_id AS "bookingId", d.registration_id AS "registrationId",
       COALESCE(b.player_name, r.player_name) AS "playerName", COALESCE(o.title, e.title) AS title,
       sum(d.amount_cents)::int AS "amountCents", (array_agg(d.method ORDER BY d.created_at))[1] AS method,
       array_agg(d.reason ORDER BY d.created_at) AS reasons, min(d.created_at) AS since
     FROM refunds_due d
     LEFT JOIN bookings b ON b.id = d.booking_id LEFT JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN event_registrations r ON r.id = d.registration_id LEFT JOIN events e ON e.id = r.event_id
     WHERE d.provider_id = $1 AND d.sent_at IS NULL
     GROUP BY d.booking_id, d.registration_id, b.player_name, r.player_name, o.title, e.title
     ORDER BY min(d.created_at)`, [providerId])
  return rows.map((r) => ({ ...r, confirm: refundConfirmText(r.playerName, r.amountCents, r.method) }))
}
