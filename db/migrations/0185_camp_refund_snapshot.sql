ALTER TABLE event_registrations
  ADD COLUMN IF NOT EXISTS refund_full_days_before int,
  ADD COLUMN IF NOT EXISTS refund_late_pct int,
  ADD COLUMN IF NOT EXISTS refund_first_day_id text;
