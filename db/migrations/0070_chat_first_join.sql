CREATE TABLE chat_first_join (
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('offering', 'event', 'group')),
  source_id   text NOT NULL,
  show_name   boolean NOT NULL,
  decided_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, source_id)
);
ALTER TABLE chat_first_join ENABLE ROW LEVEL SECURITY;
