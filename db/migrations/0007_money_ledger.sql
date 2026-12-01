ALTER TABLE payments ADD COLUMN paid_at timestamptz;
ALTER TABLE payments ADD COLUMN disputed_at timestamptz;
UPDATE payments SET paid_at = created_at WHERE status IN ('succeeded','partially_refunded','refunded','disputed');
UPDATE payments SET disputed_at = updated_at WHERE status = 'disputed';
CREATE INDEX payments_provider_paid_idx ON payments (provider_id, paid_at) WHERE paid_at IS NOT NULL;

CREATE TABLE payment_refunds (
  id                           text PRIMARY KEY,
  payment_id                   text NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  amount_cents                 int NOT NULL CHECK (amount_cents > 0),
  platform_fee_refunded_cents  int NOT NULL DEFAULT 0 CHECK (platform_fee_refunded_cents >= 0),
  refunded_at                  timestamptz NOT NULL DEFAULT now(),
  source                       text NOT NULL CHECK (source IN ('app', 'processor'))
);
CREATE INDEX payment_refunds_payment_idx ON payment_refunds (payment_id);
CREATE INDEX payment_refunds_time_idx ON payment_refunds (refunded_at);
INSERT INTO payment_refunds (id, payment_id, amount_cents, platform_fee_refunded_cents, refunded_at, source)
SELECT 'rfd_' || md5(id), id, refunded_cents,
       CASE WHEN amount_cents > 0 THEN round(platform_fee_cents::numeric * refunded_cents / amount_cents)::int ELSE 0 END,
       updated_at, 'app'
FROM payments WHERE refunded_cents > 0;
ALTER TABLE payment_refunds ENABLE ROW LEVEL SECURITY;

ALTER TABLE bookings ADD COLUMN paid_external_at timestamptz;
UPDATE bookings SET paid_external_at = updated_at WHERE payment_status = 'paid_external';
