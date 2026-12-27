ALTER TABLE sessions ADD COLUMN IF NOT EXISTS location_name text CHECK (location_name IS NULL OR char_length(location_name) <= 120);
