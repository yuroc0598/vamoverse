ALTER TABLE sessions ADD COLUMN series_cancel boolean NOT NULL DEFAULT false;
ALTER TABLE sessions ADD COLUMN original_starts_at timestamptz;
