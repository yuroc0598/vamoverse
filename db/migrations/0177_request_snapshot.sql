ALTER TABLE bookings ADD COLUMN seen_starts_at timestamptz;
ALTER TABLE bookings ADD COLUMN seen_place text;
ALTER TABLE bookings ADD COLUMN seen_price_cents int;
ALTER TABLE bookings ADD COLUMN seen_cancel_window_hours int;
ALTER TABLE bookings ADD COLUMN request_supersedes_id text REFERENCES bookings(id) ON DELETE SET NULL;
ALTER TABLE bookings ADD COLUMN request_end_reason text;
