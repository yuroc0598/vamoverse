ALTER TABLE providers ADD COLUMN private_minutes int CHECK (private_minutes BETWEEN 15 AND 240);
ALTER TABLE providers ADD COLUMN hitting_minutes int CHECK (hitting_minutes BETWEEN 15 AND 240);
ALTER TABLE providers ADD COLUMN pay_setup_at timestamptz;
ALTER TABLE providers ADD COLUMN gap_minutes int NOT NULL DEFAULT 0 CHECK (gap_minutes IN (0, 15, 30));

CREATE TABLE provider_hours (
  provider_id  text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  weekday      int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time   time NOT NULL,
  end_time     time NOT NULL,
  court_id     text REFERENCES courts(id) ON DELETE SET NULL,
  PRIMARY KEY (provider_id, weekday, start_time),
  CHECK (end_time > start_time)
);
ALTER TABLE provider_hours ENABLE ROW LEVEL SECURITY;

CREATE TABLE provider_time_off (
  id            text PRIMARY KEY,
  provider_id   text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  starts_at     timestamptz NOT NULL,
  ends_at       timestamptz NOT NULL,
  weekly        boolean NOT NULL DEFAULT false,
  repeat_until  date,
  note          text CHECK (length(note) <= 200),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at <= interval '24 hours' OR NOT weekly),
  CHECK (repeat_until IS NULL OR weekly)
);
CREATE INDEX provider_time_off_provider_idx ON provider_time_off (provider_id, starts_at);
ALTER TABLE provider_time_off ENABLE ROW LEVEL SECURITY;
