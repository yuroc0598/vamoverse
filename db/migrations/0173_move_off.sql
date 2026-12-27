ALTER TABLE bookings ADD COLUMN IF NOT EXISTS move_off_change_id text REFERENCES move_changes(id) ON DELETE SET NULL;
ALTER TABLE event_registrations ADD COLUMN IF NOT EXISTS move_off_change_id text REFERENCES move_changes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS bookings_move_off_idx ON bookings (move_off_change_id) WHERE move_off_change_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_registrations_move_off_idx ON event_registrations (move_off_change_id) WHERE move_off_change_id IS NOT NULL;
