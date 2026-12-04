CREATE TABLE chat_message_mentions (
  message_id        text NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id   text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  mentioned_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, mentioned_user_id)
);
CREATE INDEX chat_message_mentions_user_idx ON chat_message_mentions (conversation_id, mentioned_user_id, message_id);
ALTER TABLE chat_message_mentions ENABLE ROW LEVEL SECURITY;
