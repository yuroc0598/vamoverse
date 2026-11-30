ALTER TABLE bookings ADD COLUMN moved_at timestamptz;
ALTER TABLE bookings ADD COLUMN move_answered_at timestamptz;
ALTER TABLE bookings ADD COLUMN move_reminded_at timestamptz;
CREATE INDEX bookings_move_waiting_idx ON bookings (moved_at) WHERE moved_at IS NOT NULL AND move_answered_at IS NULL AND move_reminded_at IS NULL;
ALTER TABLE auth_sessions ADD COLUMN password_reset_until timestamptz;
