CREATE TABLE calendar_feeds (
  user_id          text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token            text NOT NULL UNIQUE CHECK (length(token) >= 32),
  created_at       timestamptz NOT NULL DEFAULT now(),
  rotated_at       timestamptz,
  last_fetched_at  timestamptz
);
ALTER TABLE calendar_feeds ENABLE ROW LEVEL SECURITY;
