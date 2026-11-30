CREATE TABLE orders (
  id             text PRIMARY KEY,
  payer_user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_id    text NOT NULL REFERENCES providers(id),
  kind           text NOT NULL CHECK (kind IN ('booking','event')),
  request_id     text NOT NULL CHECK (length(request_id) BETWEEN 8 AND 64),
  pay_method     text CHECK (pay_method IN ('card','venmo','zelle','cash')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payer_user_id, request_id)
);
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

ALTER TABLE bookings ADD COLUMN order_id text REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE bookings ADD COLUMN fee_share_cents int CHECK (fee_share_cents >= 0);
ALTER TABLE bookings ADD COLUMN order_position smallint;
ALTER TABLE event_registrations ADD COLUMN order_id text REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE event_registrations ADD COLUMN fee_share_cents int CHECK (fee_share_cents >= 0);
ALTER TABLE event_registrations ADD COLUMN order_position smallint;
CREATE INDEX bookings_order_idx ON bookings (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX event_registrations_order_idx ON event_registrations (order_id) WHERE order_id IS NOT NULL;

ALTER TABLE payments ADD COLUMN order_id text REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE payments ADD COLUMN checkout_lead_id text REFERENCES payments(id) ON DELETE SET NULL;
ALTER TABLE payments DROP CONSTRAINT payments_payment_intent_id_key;
CREATE INDEX payments_intent_idx ON payments (payment_intent_id) WHERE payment_intent_id IS NOT NULL;
CREATE INDEX payments_checkout_lead_idx ON payments (checkout_lead_id) WHERE checkout_lead_id IS NOT NULL;
