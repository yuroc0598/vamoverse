CREATE TABLE support_messages (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  status     text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'handled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX support_messages_user_idx ON support_messages (user_id, created_at DESC);

ALTER TABLE support_messages ENABLE ROW LEVEL SECURITY;
