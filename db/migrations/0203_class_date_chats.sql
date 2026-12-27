CREATE TABLE chat_thread_removed_sessions (
  conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id, session_id)
);
ALTER TABLE chat_thread_removed_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages DROP CONSTRAINT messages_system_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_system_kind_check CHECK (system_kind IN ('booked', 'joined', 'connected', 'chat_mode'));
ALTER TABLE messages DROP CONSTRAINT messages_text_sender_check;
ALTER TABLE messages ADD CONSTRAINT messages_text_sender_check CHECK ((kind IN ('text', 'location', 'contact') OR (kind = 'system' AND system_kind = 'chat_mode')) = (sender_user_id IS NOT NULL));
INSERT INTO conversations (id, provider_id, kind, offering_id, title, mode)
SELECT 'cnv_' || substr(md5('series:' || o.id), 1, 32), o.provider_id, 'offering', o.id, o.title,
       CASE WHEN o.audience = 'juniors' THEN 'announcement' ELSE 'chat' END
FROM offerings o
WHERE o.kind IN ('group', 'semi_private')
  AND COALESCE(cardinality(o.repeat_weekdays), 0) > 0
  AND EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled')
  AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.offering_id = o.id AND c.kind = 'offering' AND c.session_id IS NULL);
