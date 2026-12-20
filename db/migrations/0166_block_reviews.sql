-- Build 84 block-review: per-booking payment review holds. When a pair
-- blocks, their upcoming confirmed paid/charging bookings are submitted once
-- for review (one row per booking, ever). Settlement of a submitted booking
-- is held while its review is pending; unblock is NOT resolve — resolution
-- comes only from an authorized review outcome (resolver TBD). Narrow by
-- design: no pair freeze, pending bookings keep their auto-cancel path.
-- transferred distinguishes funds whose Stripe transfer already executed at
-- capture (hold cannot pull them back; reversal is a separate refund) from
-- held-pending money.
CREATE TABLE IF NOT EXISTS booking_payment_reviews (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  transferred BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS booking_payment_reviews_pending
  ON booking_payment_reviews (status) WHERE status = 'pending';
