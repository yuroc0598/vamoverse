CREATE TABLE my_page_hidden_offerings (
  provider_id text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  offering_id text NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
  hidden_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, offering_id)
);
CREATE INDEX my_page_hidden_offerings_provider_idx ON my_page_hidden_offerings (provider_id);
ALTER TABLE my_page_hidden_offerings ENABLE ROW LEVEL SECURITY;
