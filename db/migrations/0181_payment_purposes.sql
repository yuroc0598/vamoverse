CREATE TABLE IF NOT EXISTS payment_purposes (
  id text PRIMARY KEY,
  order_id text REFERENCES orders(id) ON DELETE CASCADE,
  booking_id text REFERENCES bookings(id) ON DELETE CASCADE,
  registration_id text REFERENCES event_registrations(id) ON DELETE CASCADE,
  payment_id text REFERENCES payments(id) ON DELETE CASCADE,
  purpose jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((order_id IS NOT NULL)::int + (booking_id IS NOT NULL)::int + (registration_id IS NOT NULL)::int + (payment_id IS NOT NULL)::int >= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_purposes_payment_idx ON payment_purposes (payment_id) WHERE payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payment_purposes_order_idx ON payment_purposes (order_id) WHERE payment_id IS NULL AND order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payment_purposes_booking_idx ON payment_purposes (booking_id) WHERE payment_id IS NULL AND booking_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payment_purposes_registration_idx ON payment_purposes (registration_id) WHERE payment_id IS NULL AND registration_id IS NOT NULL;
ALTER TABLE payment_purposes ENABLE ROW LEVEL SECURITY;
