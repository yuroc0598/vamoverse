ALTER TABLE users ADD COLUMN username text NOT NULL DEFAULT ('player' || substr(md5(random()::text || clock_timestamp()::text), 1, 10))
  CHECK (username ~ '^[a-z0-9._]{3,20}$');
CREATE UNIQUE INDEX users_username_unique ON users (username);

ALTER TABLE players ADD COLUMN removed_at timestamptz;
ALTER TABLE players ADD CONSTRAINT players_removed_kid_check CHECK (removed_at IS NULL OR guardian_user_id IS NOT NULL);
