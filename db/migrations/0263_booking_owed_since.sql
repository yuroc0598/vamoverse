ALTER TABLE bookings ADD COLUMN IF NOT EXISTS owed_since timestamptz;
