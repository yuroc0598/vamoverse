import type { Db } from '../../db'
import { fail } from '../../errors'

export const CHECKOUT_PENDING_REASON = 'card_checkout_pending'
const CHECKOUT_PENDING_TEXT = 'This booking just changed. Please try again.'

export async function refuseWhileCheckoutPending(t: Db, scope: { bookingIds: string[]; orderId: string | null }): Promise<void> {
  const pending = await t.query(
    `SELECT 1 FROM payments
     WHERE status = 'pending' AND mode = 'checkout' AND purpose IN ('booking', 'late_cancel_fee', 'no_show_fee')
       AND (booking_id = ANY($1::text[]) OR ($2::text IS NOT NULL AND order_id = $2))
     LIMIT 1`, [scope.bookingIds, scope.orderId])
  if (pending.length) throw fail.conflict(CHECKOUT_PENDING_TEXT, { reason: CHECKOUT_PENDING_REASON })
}
