ALTER TABLE providers ADD COLUMN availability_revision bigint NOT NULL DEFAULT 0;

ALTER TABLE provider_hours ADD COLUMN id text;
ALTER TABLE provider_hours ADD COLUMN starts_on date;
ALTER TABLE provider_hours ADD COLUMN court_explicit boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX provider_hours_id_idx ON provider_hours (id) WHERE id IS NOT NULL;

CREATE TABLE provider_availability_once (
  id             text PRIMARY KEY,
  provider_id    text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  on_date        date NOT NULL,
  start_time     time NOT NULL,
  end_time       time NOT NULL,
  court_id       text REFERENCES courts(id) ON DELETE SET NULL,
  court_explicit boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX provider_availability_once_idx ON provider_availability_once (provider_id, on_date);
ALTER TABLE provider_availability_once ENABLE ROW LEVEL SECURITY;

CREATE TABLE provider_availability_skips (
  provider_id     text NOT NULL,
  weekday         int NOT NULL,
  rule_start_time time NOT NULL,
  on_date         date NOT NULL,
  PRIMARY KEY (provider_id, weekday, rule_start_time, on_date),
  FOREIGN KEY (provider_id, weekday, rule_start_time) REFERENCES provider_hours (provider_id, weekday, start_time) ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE provider_availability_skips ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION availability_mark_court_explicit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE provider_hours SET court_explicit = true WHERE court_id = OLD.id;
  UPDATE provider_availability_once SET court_explicit = true WHERE court_id = OLD.id;
  RETURN OLD;
END
$$;
CREATE TRIGGER courts_mark_availability_explicit BEFORE DELETE ON courts FOR EACH ROW EXECUTE FUNCTION availability_mark_court_explicit();
