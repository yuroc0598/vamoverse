ALTER TABLE payments ADD COLUMN IF NOT EXISTS charge_at timestamptz;
CREATE INDEX IF NOT EXISTS payments_charge_at_idx ON payments (charge_at) WHERE status = 'pending' AND mode = 'off_session';
