ALTER TABLE payments ADD COLUMN IF NOT EXISTS quote_version text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS quote_snapshot jsonb;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS quote_outcome jsonb;
