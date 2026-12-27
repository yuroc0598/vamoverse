ALTER TABLE event_days ADD COLUMN IF NOT EXISTS moved_by_coach boolean NOT NULL DEFAULT false;
ALTER TABLE event_days ADD COLUMN IF NOT EXISTS moved_at timestamptz;
ALTER TABLE event_days ADD COLUMN IF NOT EXISTS moved_from_start timestamptz;
ALTER TABLE event_days ADD COLUMN IF NOT EXISTS moved_from_end timestamptz;
ALTER TABLE event_days ADD COLUMN IF NOT EXISTS moved_from_place text;
