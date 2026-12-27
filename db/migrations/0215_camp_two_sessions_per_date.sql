ALTER TABLE event_days DROP CONSTRAINT IF EXISTS event_days_event_id_date_key;
ALTER TABLE event_days ADD CONSTRAINT event_days_event_id_starts_at_key UNIQUE (event_id, starts_at);
