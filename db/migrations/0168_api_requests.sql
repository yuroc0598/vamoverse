CREATE TABLE api_requests (
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         text NOT NULL CHECK (length(key) BETWEEN 8 AND 64),
  fingerprint text NOT NULL,
  status      integer,
  answer      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX api_requests_created_idx ON api_requests (created_at);
ALTER TABLE api_requests ENABLE ROW LEVEL SECURITY;
