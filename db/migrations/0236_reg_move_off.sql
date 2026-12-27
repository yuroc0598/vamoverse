ALTER TABLE event_registrations ADD COLUMN IF NOT EXISTS move_off_change_id text REFERENCES move_changes(id) ON DELETE SET NULL;
