ALTER TABLE providers ADD COLUMN IF NOT EXISTS payouts_disconnected boolean NOT NULL DEFAULT false;
