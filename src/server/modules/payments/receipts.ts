import { MARK_PAID_COPY, PAID_FIX_COPY } from '@/lib/format'
import type { Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'

type Target = { bookingId: string } | { registrationId: string }

const DIRECT = ['venmo', 'zelle', 'cash']

export const claimKey = (target: Target, claimAt: Date | string) =>
  `${'bookingId' in target ? target.bookingId : target.registrationId}:${new Date(claimAt).toISOString()}`

export async function recordReceipt(t: Db, input: { providerId: string; target: Target; amountCents: number; method: string | null; at?: Date | string; claimKey?: string | null }): Promise<string | null> {
  if (input.amountCents <= 0) return null
  const rows = await t.query<{ id: string }>(
    `INSERT INTO outside_receipts (id, provider_id, booking_id, registration_id, amount_cents, method, received_at, claim_key)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now()), $8) ON CONFLICT (claim_key) DO NOTHING RETURNING id`,
    [newId('orc'), input.providerId, 'bookingId' in input.target ? input.target.bookingId : null, 'registrationId' in input.target ? input.target.registrationId : null,
      input.amountCents, input.method && DIRECT.includes(input.method) ? input.method : null, input.at ?? null, input.claimKey ?? null])
  return rows[0]?.id ?? null
}

export const UNDO_MINUTES = 10

export interface MarkPaidUndo { status: string; paymentStatus: string; payMethod: string | null; sentMethod: string | null; sentAt: string | null; sentCents: number | null; sentBackCents: number; notReceivedAt: string | null
  balanceDueCents: number | null; paidExternalCents?: number; cardTiming?: string | null; receiptId: string | null; payments: { id: string; status: string }[] }

export const SNAPSHOT_COLUMNS = `status, payment_status AS "paymentStatus", pay_method AS "payMethod", sent_method AS "sentMethod", sent_at AS "sentAt", sent_cents AS "sentCents",
  sent_back_cents AS "sentBackCents", not_received_at AS "notReceivedAt", balance_due_cents AS "balanceDueCents"`

export async function cancelOpenPayments(t: Db, col: 'booking_id' | 'registration_id', id: string): Promise<{ id: string; status: string }[]> {
  return t.query<{ id: string; status: string }>(
    `WITH c AS (SELECT id, status FROM payments WHERE ${col} = $1 AND status IN ('pending','failed') FOR UPDATE)
     UPDATE payments p SET status = 'canceled', updated_at = now() FROM c WHERE p.id = c.id RETURNING c.id, c.status`, [id])
}

export async function undoCheck(t: Db, col: 'booking_id' | 'registration_id', row: { id: string; status: string; paymentStatus: string; paidExternalAt: Date | null; undo: MarkPaidUndo | null }): Promise<MarkPaidUndo> {
  if (!row.undo || row.paymentStatus !== 'paid_external' || !row.paidExternalAt) throw fail.conflict(MARK_PAID_COPY.nothing, { reason: 'undo_blocked' })
  if (Date.now() - new Date(row.paidExternalAt).getTime() > UNDO_MINUTES * 60_000) throw fail.conflict(MARK_PAID_COPY.expired, { reason: 'undo_expired' })
  const snapTable = col === 'booking_id' ? 'bookings' : 'event_registrations'
  const since = await t.query(
    `SELECT 1 FROM refunds_due WHERE ${col} = $1 AND created_at >= $2
     UNION ALL SELECT 1 FROM payments WHERE ${col} = $1 AND (created_at > (SELECT paid_external_at FROM ${snapTable} WHERE id = $1) OR updated_at > (SELECT paid_external_at FROM ${snapTable} WHERE id = $1))
     UNION ALL SELECT 1 FROM payments WHERE id = ANY($3) AND status <> 'canceled'`, [row.id, row.paidExternalAt, row.undo.payments.map((p) => p.id)])
  if (since.length || row.status !== row.undo.status) throw fail.conflict(MARK_PAID_COPY.blocked, { reason: 'undo_blocked' })
  if (row.undo.receiptId) await reverseReceipt(t, row.undo.receiptId)
  for (const p of row.undo.payments) await t.query(`UPDATE payments SET status = $2, updated_at = now() WHERE id = $1 AND status = 'canceled'`, [p.id, p.status])
  return row.undo
}

const LIVE_RECEIPTS = `amount_cents > 0 AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = outside_receipts.id)`

export async function reverseReceipt(t: Db, receiptId: string): Promise<void> {
  await t.query(`UPDATE outside_receipts SET claim_key = NULL WHERE id = $1`, [receiptId])
  await t.query(
    `INSERT INTO outside_receipts (id, provider_id, booking_id, registration_id, amount_cents, method, received_at, reverses_id)
     SELECT $2, provider_id, booking_id, registration_id, -amount_cents, method, received_at, id FROM outside_receipts WHERE id = $1 AND ${LIVE_RECEIPTS}`, [receiptId, newId('orc')])
}

interface Live { id: string; providerId: string; amountCents: number; method: string | null; receivedAt: Date }

async function liveReceipts(t: Db, col: 'booking_id' | 'registration_id', id: string): Promise<Live[]> {
  return t.query<Live>(`SELECT id, provider_id AS "providerId", amount_cents AS "amountCents", method, received_at AS "receivedAt" FROM outside_receipts WHERE ${col} = $1 AND ${LIVE_RECEIPTS} ORDER BY received_at, id`, [id])
}

export async function fixCheck(t: Db, col: 'booking_id' | 'registration_id', id: string, paymentStatus: string): Promise<void> {
  if (paymentStatus !== 'paid_external') throw fail.conflict(PAID_FIX_COPY.notOutside, { reason: 'not_paid_outside' })
  const back = await t.query<{ sent: boolean }>(`SELECT sent_at IS NOT NULL AS sent FROM refunds_due WHERE ${col} = $1`, [id])
  if (back.some((r) => r.sent)) throw fail.conflict(PAID_FIX_COPY.sentBack, { reason: 'money_sent_back' })
  if (back.length) throw fail.conflict(PAID_FIX_COPY.goingBack, { reason: 'money_going_back' })
}

export async function changeReceiptMethod(t: Db, col: 'booking_id' | 'registration_id', id: string, method: string): Promise<void> {
  for (const r of await liveReceipts(t, col, id)) {
    if (r.method === method) continue
    await reverseReceipt(t, r.id)
    await t.query(
      `INSERT INTO outside_receipts (id, provider_id, booking_id, registration_id, amount_cents, method, received_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [newId('orc'), r.providerId, col === 'booking_id' ? id : null, col === 'registration_id' ? id : null, r.amountCents, method, r.receivedAt])
  }
}

export async function reverseAllReceipts(t: Db, col: 'booking_id' | 'registration_id', id: string): Promise<number> {
  const live = await liveReceipts(t, col, id)
  for (const r of live) await reverseReceipt(t, r.id)
  return live.reduce((sum, r) => sum + r.amountCents, 0)
}
