ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cancel_window_hours int CHECK (cancel_window_hours IS NULL OR cancel_window_hours BETWEEN 0 AND 168);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS late_cancel_fee_pct int CHECK (late_cancel_fee_pct IS NULL OR late_cancel_fee_pct BETWEEN 0 AND 100);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS no_show_fee_pct int CHECK (no_show_fee_pct IS NULL OR no_show_fee_pct BETWEEN 0 AND 100);
