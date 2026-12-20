import type { Db } from '../../db'
import { businessNow } from '../../business-clock'

export async function submitBlockReviews(t: Db, aUserId: string, bUserId: string): Promise<number> {
  const rows = await t.query<{ id: string }>(
    `INSERT INTO booking_payment_reviews (booking_id, provider_id, user_id, transferred)
     SELECT b.id, b.provider_id, b.booked_by_user_id,
       EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.purpose = 'booking' AND p.status = 'succeeded')
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id
     WHERE b.status = 'confirmed' AND b.payment_status IN ('paid', 'paid_external', 'charging')
       AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz
       AND ((pr.user_id = $1 AND (b.booked_by_user_id = $2 OR b.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2)))
         OR (pr.user_id = $2 AND (b.booked_by_user_id = $1 OR b.player_id IN (SELECT id FROM players WHERE user_id = $1 OR guardian_user_id = $1))))
     ON CONFLICT (booking_id) DO UPDATE SET status = 'pending', resolved_at = NULL
     RETURNING booking_payment_reviews.booking_id AS id`,
    [aUserId, bUserId, businessNow()])
  return rows.length
}

export async function bookingSettlementHeld(t: Db, bookingId: string): Promise<boolean> {
  const [row] = await t.query<{ id: string }>(
    `SELECT booking_id AS id FROM booking_payment_reviews WHERE booking_id = $1 AND status = 'pending'`, [bookingId])
  return Boolean(row)
}

export async function resolveBlockReviews(t: Db, aUserId: string, bUserId: string): Promise<string[]> {
  const done = await t.query<{ bookingId: string }>(
    `UPDATE booking_payment_reviews SET status = 'resolved', resolved_at = now()
     WHERE status = 'pending' AND (
       (user_id = $1 AND provider_id IN (SELECT id FROM providers WHERE user_id = $2)) OR
       (user_id = $2 AND provider_id IN (SELECT id FROM providers WHERE user_id = $1)))
     RETURNING booking_id AS "bookingId"`,
    [aUserId, bUserId])
  return done.map((r) => r.bookingId)
}
