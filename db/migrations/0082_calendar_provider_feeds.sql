CREATE TABLE calendar_provider_feeds (
  user_id         text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider        text NOT NULL CHECK (provider IN ('google', 'outlook')),
  token           text NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
                  CHECK (token ~ '^[0-9a-f]{64}$'),
  token_hash      bytea GENERATED ALWAYS AS (sha256(decode(token, 'hex'))) STORED UNIQUE,
  first_served_at timestamptz,
  PRIMARY KEY (user_id, provider)
);

ALTER TABLE calendar_provider_feeds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calendar_provider_feeds FROM PUBLIC;
