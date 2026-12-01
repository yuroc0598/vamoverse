CREATE TABLE series_skips (
  offering_id  text NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
  date         date NOT NULL,
  reason       text NOT NULL CHECK (reason IN ('event')),
  detail       text CHECK (length(detail) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (offering_id, date)
);
ALTER TABLE series_skips ENABLE ROW LEVEL SECURITY;
