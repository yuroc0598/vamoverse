CREATE TABLE event_day_cancel_outcomes (
  registration_id text NOT NULL REFERENCES event_registrations (id) ON DELETE CASCADE,
  day_id text NOT NULL REFERENCES event_days (id) ON DELETE CASCADE,
  cancelled_by text NOT NULL CHECK (cancelled_by IN ('coach', 'family')),
  late boolean NOT NULL,
  fee_cents integer NOT NULL DEFAULT 0,
  card_back_cents integer NOT NULL DEFAULT 0,
  outside_back_cents integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (registration_id, day_id)
);
ALTER TABLE event_day_cancel_outcomes ENABLE ROW LEVEL SECURITY;
