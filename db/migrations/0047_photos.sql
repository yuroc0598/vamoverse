CREATE TABLE photos (
  id            text PRIMARY KEY,
  user_id       text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player_id     text REFERENCES players(id) ON DELETE CASCADE,
  content_type  text NOT NULL CHECK (content_type = 'image/jpeg'),
  bytes         bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 1048576),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX photos_user_idx ON photos (user_id);
ALTER TABLE photos ENABLE ROW LEVEL SECURITY;

ALTER TABLE players ADD COLUMN avatar_url text CHECK (avatar_url LIKE '/api/photos/%');
