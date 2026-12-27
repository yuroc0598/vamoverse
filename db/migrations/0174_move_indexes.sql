CREATE INDEX IF NOT EXISTS move_changes_supersedes_idx ON move_changes (supersedes) WHERE supersedes IS NOT NULL;
CREATE INDEX IF NOT EXISTS move_changes_replaced_idx ON move_changes (replaced_by) WHERE replaced_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS move_dates_change_idx ON move_dates (change_id, state);
