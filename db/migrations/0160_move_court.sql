-- Build 83 C14 follow-up: mark which dimensions the latest revision touched
-- so the pending prompt names exactly those (time delta and/or new court),
-- never a stale dimension. Each marker mirrors moved_at exactly on revisions
-- that touch its dimension (equality means "latest revision touched it").
-- History (moved_from) is never touched by these columns. Legacy pending
-- rows (both null) fall back to moved_from.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS move_court_at TIMESTAMPTZ NULL;
