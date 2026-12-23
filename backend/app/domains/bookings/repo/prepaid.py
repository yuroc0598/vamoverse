from __future__ import annotations

PAYMENT_BLOCK = """SELECT
    b.sent_at IS NOT NULL AS claimed,
    EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.mode = 'checkout' AND p.status = 'pending') AS checkout,
    EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.purpose <> 'card_setup'
      AND p.status IN ('pending','succeeded','partially_refunded','refunded','disputed')) AS paid,
    b.balance_due_cents IS NOT NULL AS partial
    FROM bookings b WHERE b.id = $1"""
