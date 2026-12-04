CREATE TABLE chat_message_mention_spans (
  message_id        text NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  ordinal           integer NOT NULL CHECK (ordinal >= 0),
  conversation_id   text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  mentioned_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_offset      integer NOT NULL CHECK (start_offset >= 0),
  end_offset        integer NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, ordinal),
  CHECK (end_offset > start_offset)
);
CREATE INDEX chat_message_mention_spans_user_idx ON chat_message_mention_spans (conversation_id, mentioned_user_id);
ALTER TABLE chat_message_mention_spans ENABLE ROW LEVEL SECURITY;
