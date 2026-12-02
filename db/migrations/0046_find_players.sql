ALTER TABLE users ADD COLUMN find_visibility text NOT NULL DEFAULT 'everyone' CHECK (find_visibility IN ('everyone', 'connections', 'none'));
ALTER TABLE users ADD COLUMN city text CHECK (length(city) BETWEEN 1 AND 80);

CREATE TABLE user_blocks (
  blocker_user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_user_id, blocked_user_id),
  CHECK (blocker_user_id <> blocked_user_id)
);
CREATE INDEX user_blocks_blocked_idx ON user_blocks (blocked_user_id);
ALTER TABLE user_blocks ENABLE ROW LEVEL SECURITY;

ALTER TABLE conversations ALTER COLUMN provider_id DROP NOT NULL;
ALTER TABLE conversations ADD COLUMN pair_user_a text REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE conversations ADD COLUMN pair_user_b text REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE conversations DROP CONSTRAINT conversations_kind_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_kind_check CHECK (kind IN ('direct', 'offering', 'event', 'group', 'pair'));
ALTER TABLE conversations DROP CONSTRAINT conversations_mode_kind_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_mode_kind_check CHECK ((kind IN ('direct', 'pair')) = (mode IS NULL));
ALTER TABLE conversations ADD CONSTRAINT conversations_pair_check CHECK ((kind = 'pair') = (pair_user_a IS NOT NULL AND pair_user_b IS NOT NULL AND pair_user_a < pair_user_b));
ALTER TABLE conversations ADD CONSTRAINT conversations_provider_check CHECK ((kind = 'pair') = (provider_id IS NULL));
CREATE UNIQUE INDEX conversations_one_pair ON conversations (pair_user_a, pair_user_b) WHERE kind = 'pair';

ALTER TABLE message_reports ALTER COLUMN provider_id DROP NOT NULL;
