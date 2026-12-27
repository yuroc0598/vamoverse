ALTER TABLE refunds_due ADD COLUMN IF NOT EXISTS day_id text;
ALTER TABLE payment_refunds ADD COLUMN IF NOT EXISTS day_id text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refund_day_id text;
