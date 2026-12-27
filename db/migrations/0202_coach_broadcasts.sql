CREATE TABLE coach_broadcasts (
  id text PRIMARY KEY,
  provider_id text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  sender_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  mode text NOT NULL CHECK (mode IN ('private', 'group')),
  thread_id text REFERENCES conversations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
CREATE INDEX coach_broadcasts_provider_idx ON coach_broadcasts (provider_id, created_at DESC, id DESC);
ALTER TABLE coach_broadcasts ENABLE ROW LEVEL SECURITY;
CREATE TABLE coach_broadcast_deliveries (
  broadcast_id text NOT NULL REFERENCES coach_broadcasts(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id text REFERENCES conversations(id) ON DELETE CASCADE,
  message_id text REFERENCES messages(id) ON DELETE SET NULL,
  state text NOT NULL CHECK (state IN ('sent', 'failed', 'gone')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (broadcast_id, user_id)
);
CREATE INDEX coach_broadcast_deliveries_message_idx ON coach_broadcast_deliveries (message_id);
ALTER TABLE coach_broadcast_deliveries ENABLE ROW LEVEL SECURITY;
