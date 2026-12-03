import { processingFeeCents } from '@/lib/fees'
import { formatMoney, nameList, ORDER_COPY } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'

export const MAX_ORDER_PLAYERS = 6

export function feeShares(prices: number[]): number[] {
  const total = prices.reduce((n, p) => n + p, 0)
  const fee = processingFeeCents(total)
  if (!total) return prices.map(() => 0)
  const shares = prices.map((p) => Math.floor((fee * p) / total))
  shares[shares.length - 1] += fee - shares.reduce((n, s) => n + s, 0)
  return shares
}

export interface OrderRow { id: string; kind: 'booking' | 'event'; payerUserId: string; providerId: string; payMethod: PayMethod | null }

const ORDER_COLUMNS = `id, kind, payer_user_id AS "payerUserId", provider_id AS "providerId", pay_method AS "payMethod"`

export async function findOrder(db: Db, payerUserId: string, requestId: string): Promise<OrderRow | null> {
  return maybeOne<OrderRow>(db, `SELECT ${ORDER_COLUMNS} FROM orders WHERE payer_user_id = $1 AND request_id = $2`, [payerUserId, requestId])
}

export async function getOrder(db: Db, orderId: string, opts: { forUpdate?: boolean } = {}): Promise<OrderRow | null> {
  return maybeOne<OrderRow>(db, `SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1${opts.forUpdate ? ' FOR UPDATE' : ''}`, [orderId])
}

export async function createOrder(t: Db, o: { payerUserId: string; providerId: string; kind: 'booking' | 'event'; requestId: string; payMethod: PayMethod | null }): Promise<string> {
  const id = newId('ord')
  const rows = await t.query<{ id: string }>(
    `INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id, pay_method) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (payer_user_id, request_id) DO NOTHING RETURNING id`, [id, o.payerUserId, o.providerId, o.kind, o.requestId, o.payMethod])
  if (!rows.length) throw fail.conflict('This was already sent. Open it from your calendar.', { reason: 'order_exists' })
  return id
}

const CLAIM_LIVE: Record<'bookings' | 'event_registrations', string> = {
  bookings: `('confirmed','attended','late_cancelled','no_show')`,
  event_registrations: `('confirmed')`,
}

export async function orderHasOpenClaim(t: Db, table: 'bookings' | 'event_registrations', orderId: string): Promise<boolean> {
  const rows = await t.query(
    `SELECT 1 FROM ${table} WHERE order_id = $1 AND status IN ${CLAIM_LIVE[table]} AND payment_status IN ('due','failed') AND sent_at IS NOT NULL LIMIT 1`, [orderId])
  return rows.length > 0
}

export async function orderIsPayLater(t: Db, orderId: string): Promise<boolean> {
  const rows = await t.query(`SELECT 1 FROM bookings WHERE order_id = $1 AND card_timing IN ('after_session','day_before') LIMIT 1`, [orderId])
  return rows.length > 0
}

export async function reshareOrder(t: Db, orderId: string | null | undefined): Promise<void> {
  const order = orderId ? await getOrder(t, orderId) : null
  if (!order) return
  const table = order.kind === 'booking' ? 'bookings' : 'event_registrations'
  const rows = await t.query<{ id: string; price: number }>(
    `SELECT id, price_cents AS price FROM ${table} WHERE order_id = $1 AND status IN ('held','offered','invited') AND payment_status = 'due' AND pay_method = 'card'
     ORDER BY order_position, created_at, id`, [order.id])
  const shares = feeShares(rows.map((r) => r.price))
  for (const [i, r] of rows.entries()) await t.query(`UPDATE ${table} SET fee_share_cents = $2 WHERE id = $1`, [r.id, shares[i]])
}

export async function cancelOrderCheckouts(t: Db, orderId: string): Promise<string[]> {
  const rows = await t.query<{ id: string }>(
    `WITH hit AS (
       UPDATE payments p SET status = 'canceled', updated_at = now() WHERE p.order_id = $1 AND p.status = 'pending' AND p.mode = 'checkout'
       RETURNING COALESCE(p.checkout_lead_id, p.id) AS lead)
     SELECT DISTINCT l.checkout_session_id AS id FROM hit JOIN payments l ON l.id = hit.lead WHERE l.checkout_session_id IS NOT NULL`, [orderId])
  return rows.map((r) => r.id)
}

export async function reuseGroup(t: Db, orderId: string, want: { id: string; amountCents: number; feeCents: number }[], column: 'booking_id' | 'registration_id'): Promise<string[] | null> {
  const pending = await t.query<{ id: string; target: string; amountCents: number; feeCents: number; lead: string | null }>(
    `SELECT id, ${column} AS target, amount_cents AS "amountCents", processing_fee_cents AS "feeCents", checkout_lead_id AS lead
     FROM payments WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout'`, [orderId])
  if (pending.length !== want.length || new Set(pending.map((p) => p.lead)).size !== 1) return null
  const ids: string[] = []
  for (const w of want) {
    const p = pending.find((x) => x.target === w.id && x.amountCents === w.amountCents && x.feeCents === w.feeCents)
    if (!p) return null
    ids.push(p.id)
  }
  const lead = pending[0].lead
  return !lead || ids.includes(lead) ? ids : null
}

export interface OrderItem { id: string; playerName: string; priceCents: number; feeCents: number; status: string; paymentStatus: string; payMethod: PayMethod | null; sentAt: Date | null }

export async function orderItems(db: Db, order: Pick<OrderRow, 'id' | 'kind'>): Promise<OrderItem[]> {
  const table = order.kind === 'booking' ? 'bookings' : 'event_registrations'
  return db.query<OrderItem>(
    `SELECT id, player_name AS "playerName", price_cents AS "priceCents", CASE WHEN pay_method = 'card' THEN COALESCE(fee_share_cents, 0) ELSE 0 END AS "feeCents",
       status, payment_status AS "paymentStatus", pay_method AS "payMethod", sent_at AS "sentAt"
     FROM ${table} WHERE order_id = $1 ORDER BY order_position, created_at, id`, [order.id])
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

export const playersText = (names: string[]) => nameList(names.map(firstName))

export interface OrderSummary { id: string; totalCents: number; totalText: string; playersText: string; text: string }

const LIVE = new Set(['held', 'offered', 'invited', 'confirmed', 'attended', 'late_cancelled', 'no_show'])

export async function orderSummary(db: Db, orderId: string | null | undefined): Promise<OrderSummary | null> {
  if (!orderId) return null
  const order = await getOrder(db, orderId)
  if (!order) return null
  const items = (await orderItems(db, order)).filter((i) => LIVE.has(i.status))
  if (items.length < 2) return null
  const totalCents = items.reduce((n, i) => n + i.priceCents + i.feeCents, 0)
  const players = playersText(items.map((i) => i.playerName))
  const same = items.every((i) => i.priceCents === items[0].priceCents && i.feeCents === 0)
  const text = (same ? ORDER_COPY.playersEach.replace('{each}', formatMoney(items[0].priceCents)) : ORDER_COPY.players).replace('{players}', players).replace('{amount}', formatMoney(totalCents))
  return { id: order.id, totalCents, totalText: formatMoney(totalCents), playersText: players, text }
}
