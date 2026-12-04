import { formatMoney, PAY_METHOD_LABELS, RECEIPT_COPY } from '@/lib/format'
import type { Db } from '../../db'
import { playersText } from './orders'

export interface Receipt { id: string; paidAt: Date; title: string; amountCents: number; amountText: string; how: string; providerName: string; refundedText: string | null; link: string }

interface Row { key: string; paidAt: Date; title: string; names: string[]; cents: number; refunded: number; method: string; providerName: string; bookingId: string | null; registrationId: string | null }

export async function familyReceipts(db: Db, userId: string): Promise<Receipt[]> {
  const card = await db.query<Row>(
    `SELECT COALESCE(p.order_id, p.checkout_lead_id, p.id) AS key, min(p.paid_at) AS "paidAt", min(COALESCE(o.title, e.title)) AS title,
       array_agg(COALESCE(b.player_name, r.player_name) ORDER BY COALESCE(b.order_position, r.order_position), p.id) AS names,
       sum(p.amount_cents + p.processing_fee_cents)::int AS cents, sum(p.refunded_cents)::int AS refunded, 'card' AS method,
       min(u.display_name) AS "providerName", min(p.booking_id) AS "bookingId", min(p.registration_id) AS "registrationId"
     FROM payments p JOIN providers pr ON pr.id = p.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN event_registrations r ON r.id = p.registration_id LEFT JOIN events e ON e.id = r.event_id
     WHERE p.payer_user_id = $1 AND p.paid_at IS NOT NULL AND p.purpose <> 'card_setup' AND (b.id IS NOT NULL OR r.id IS NOT NULL)
     GROUP BY 1`, [userId])
  const outside = await db.query<Row>(
    `SELECT COALESCE(b.order_id, r.order_id, x.id) AS key, min(x.received_at) AS "paidAt", min(COALESCE(o.title, e.title)) AS title,
       array_agg(COALESCE(b.player_name, r.player_name) ORDER BY x.received_at, x.id) AS names, sum(x.amount_cents)::int AS cents, 0 AS refunded,
       COALESCE(min(x.method), 'cash') AS method, min(u.display_name) AS "providerName", min(x.booking_id) AS "bookingId", min(x.registration_id) AS "registrationId"
     FROM outside_receipts x JOIN providers pr ON pr.id = x.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN bookings b ON b.id = x.booking_id LEFT JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN event_registrations r ON r.id = x.registration_id LEFT JOIN events e ON e.id = r.event_id
     WHERE COALESCE(b.booked_by_user_id, r.booked_by_user_id) = $1
       AND x.reverses_id IS NULL AND NOT EXISTS (SELECT 1 FROM outside_receipts rev WHERE rev.reverses_id = x.id)
     GROUP BY 1`, [userId])
  return [...card, ...outside]
    .sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime())
    .slice(0, 100)
    .map((r) => ({
      id: r.key, paidAt: r.paidAt, title: `${r.title} · ${playersText([...new Set(r.names)])}`,
      amountCents: r.cents, amountText: formatMoney(r.cents), how: PAY_METHOD_LABELS[r.method as keyof typeof PAY_METHOD_LABELS] ?? r.method,
      providerName: r.providerName, refundedText: r.refunded > 0 ? RECEIPT_COPY.refunded.replace('{amount}', formatMoney(r.refunded)) : null,
      link: r.bookingId ? `/b/${r.bookingId}` : `/r/${r.registrationId}`,
    }))
}
