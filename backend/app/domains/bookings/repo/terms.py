from __future__ import annotations

BOOKING_CARD = """SELECT COALESCE(sum(amount_cents - refund_requested_cents), 0)::int AS "cardCents", COALESCE(sum(processing_fee_cents - fee_refund_requested_cents), 0)::int AS "cardFeeCents"
     FROM payments WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded')"""

REFUNDED_SO_FAR = "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments WHERE booking_id = $1"
