CREATE TABLE move_dates (
  id            text PRIMARY KEY,
  change_id     text NOT NULL REFERENCES move_changes(id) ON DELETE CASCADE,
  session_id    text REFERENCES sessions(id) ON DELETE CASCADE,
  day_id        text REFERENCES event_days(id) ON DELETE CASCADE,
  changes       text[] NOT NULL DEFAULT '{}',
  old_starts_at timestamptz,
  old_ends_at   timestamptz,
  new_starts_at timestamptz,
  new_ends_at   timestamptz,
  old_court_id  text REFERENCES courts(id) ON DELETE SET NULL,
  new_court_id  text REFERENCES courts(id) ON DELETE SET NULL,
  old_place     text,
  new_place     text,
  state         text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'moved', 'stayed', 'cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((session_id IS NULL) <> (day_id IS NULL))
);
CREATE UNIQUE INDEX move_dates_change_session_idx ON move_dates (change_id, session_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX move_dates_change_day_idx ON move_dates (change_id, day_id) WHERE day_id IS NOT NULL;
CREATE INDEX move_dates_session_idx ON move_dates (session_id) WHERE state = 'open';
CREATE INDEX move_dates_day_idx ON move_dates (day_id) WHERE state = 'open';
ALTER TABLE move_dates ENABLE ROW LEVEL SECURITY;
