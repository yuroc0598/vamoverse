CREATE TABLE event_day_kept_fees (
  registration_id text NOT NULL REFERENCES event_registrations(id) ON DELETE CASCADE,
  day_id          text NOT NULL REFERENCES event_days(id) ON DELETE CASCADE,
  kept_cents      integer NOT NULL CHECK (kept_cents > 0),
  PRIMARY KEY (registration_id, day_id)
);
