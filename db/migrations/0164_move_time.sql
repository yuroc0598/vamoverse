-- Build 83 consent fix (forward of 0160): mark the latest revision as
-- time-touching so the pending prompt names the time delta exactly when the
-- latest revision moved the time — and stays silent about time on court-only
-- revisions (no stale time text). Mirrors moved_at exactly on notifiers that
-- move the time (equality means "latest revision touched time").
-- Idempotent (IF NOT EXISTS): lanes that hand-added the column, or that
-- applied the pre-split 0160 carrying both columns, upgrade clean. History
-- (moved_from) is never touched by this column. Renamed to 0164 at compose:
-- 0161 already carries the removed-dates RLS line (content order-independent).
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS move_time_at TIMESTAMPTZ NULL;
