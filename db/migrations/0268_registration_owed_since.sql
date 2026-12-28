ALTER TABLE event_registrations ADD COLUMN IF NOT EXISTS owed_since timestamptz;
