CREATE TABLE my_page_hidden_events (
  provider_id text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  event_id    text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  hidden_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, event_id)
);
CREATE INDEX my_page_hidden_events_provider_idx ON my_page_hidden_events (provider_id);
ALTER TABLE my_page_hidden_events ENABLE ROW LEVEL SECURITY;
