import type { Db } from '../../db'
import { COACH_OWED_SQL, OWED_AMOUNT_SQL, UPCOMING_UNPAID_SQL } from '../bookings/owed'
import { unclaimedSql } from './direct'

// Build 81 (CTO): per-session takings from authoritative accounting — the
// same buckets the Money pages use. Never roster sums (no seat counts) and
// never sticker sums (no offering price × anything); OWED_AMOUNT_SQL is the
// receivable itself (balance due or price), identical to the To-pay pipeline.
// Buckets are disjoint by construction: card/refund legs read settled card
// money, receipts read outside money, sent-back reads returned money, and the
// owed leg only counts payment_status due/failed remainders net of sent
// claims — the same split moneySummary uses. Clamped at zero: list totals
// are income-only; the full ledger lives in the Money detail endpoints.
const CARD_LEG = (idCol: string) => `
  SELECT ${idCol} AS id, COALESCE(SUM(p.amount_cents), 0)::int AS n
  FROM payments p JOIN bookings b ON b.id = p.booking_id
  WHERE ${idCol} = ANY($1::text[]) AND b.provider_id = $2
    AND p.purpose <> 'card_setup' AND p.paid_at IS NOT NULL
  GROUP BY ${idCol}`
const REFUND_LEG = (idCol: string) => `
  SELECT ${idCol} AS id, COALESCE(SUM(-r.amount_cents), 0)::int AS n
  FROM payment_refunds r JOIN payments p ON p.id = r.payment_id JOIN bookings b ON b.id = p.booking_id
  WHERE ${idCol} = ANY($1::text[]) AND b.provider_id = $2
  GROUP BY ${idCol}`
const RECEIPT_LEG = (idCol: string) => `
  SELECT ${idCol} AS id, COALESCE(SUM(rc.amount_cents), 0)::int AS n
  FROM outside_receipts rc JOIN bookings b ON b.id = rc.booking_id
  WHERE ${idCol} = ANY($1::text[]) AND b.provider_id = $2 AND rc.reverses_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = rc.id)
  GROUP BY ${idCol}`
const SENT_BACK_LEG = (idCol: string) => `
  SELECT ${idCol} AS id, COALESCE(SUM(-d.amount_cents), 0)::int AS n
  FROM refunds_due d JOIN bookings b ON b.id = d.booking_id
  WHERE ${idCol} = ANY($1::text[]) AND b.provider_id = $2 AND d.sent_at IS NOT NULL
  GROUP BY ${idCol}`
const OWED_LEG = (idCol: string) => `
  SELECT ${idCol} AS id, COALESCE(SUM(${unclaimedSql('b', OWED_AMOUNT_SQL)}), 0)::int AS n
  FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id
  WHERE ${idCol} = ANY($1::text[]) AND b.provider_id = $2 AND ((${COACH_OWED_SQL}) OR (${UPCOMING_UNPAID_SQL}))
  GROUP BY ${idCol}`

async function legs(db: Db, providerId: string, ids: string[], idCol: string): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const out = new Map<string, number>()
  for (const leg of [CARD_LEG(idCol), REFUND_LEG(idCol), RECEIPT_LEG(idCol), SENT_BACK_LEG(idCol), OWED_LEG(idCol)]) {
    for (const r of await db.query<{ id: string; n: number }>(leg, [ids, providerId])) {
      out.set(r.id, (out.get(r.id) ?? 0) + Number(r.n))
    }
  }
  for (const [id, n] of out) out.set(id, Math.max(0, n))
  return out
}

// Session-grain takings for the provider's own sessions.
export const sessionTotals = (db: Db, providerId: string, sessionIds: string[]): Promise<Map<string, number>> =>
  legs(db, providerId, sessionIds, 'b.session_id')

// Booking-grain takings (1:1 counterpart amounts).
export const bookingTotals = (db: Db, providerId: string, bookingIds: string[]): Promise<Map<string, number>> =>
  legs(db, providerId, bookingIds, 'b.id')
