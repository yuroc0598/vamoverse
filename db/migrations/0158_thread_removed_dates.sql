CREATE TABLE chat_thread_removed_dates (
  conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date text NOT NULL CHECK (date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id, date)
);
