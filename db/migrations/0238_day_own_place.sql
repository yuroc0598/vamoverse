ALTER TABLE event_days ADD COLUMN court_id text REFERENCES courts(id) ON DELETE SET NULL;
ALTER TABLE event_days ADD COLUMN location_name text CHECK (location_name IS NULL OR length(location_name) BETWEEN 1 AND 120);
