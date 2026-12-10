ALTER TABLE providers ADD COLUMN show_credentials boolean NOT NULL DEFAULT true;
ALTER TABLE providers ADD COLUMN show_upcoming boolean NOT NULL DEFAULT true;

CREATE TABLE my_page_hidden_sessions (
  provider_id text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  session_id  text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  hidden_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, session_id)
);

ALTER TABLE my_page_hidden_sessions ENABLE ROW LEVEL SECURITY;
