CREATE TABLE chat_group_details (
  conversation_id  text PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  plan             text CHECK (plan IS NULL OR length(plan) BETWEEN 1 AND 2000),
  description      text CHECK (description IS NULL OR length(description) BETWEEN 1 AND 2000),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE chat_group_details ENABLE ROW LEVEL SECURITY;

CREATE TABLE chat_group_announcements (
  id               text PRIMARY KEY,
  conversation_id  text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  author_user_id   text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body             text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  message_id       text NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_group_announcements_page_idx ON chat_group_announcements (conversation_id, created_at DESC, id DESC);
ALTER TABLE chat_group_announcements ENABLE ROW LEVEL SECURITY;

CREATE TABLE chat_group_pins (
  id                  text PRIMARY KEY,
  conversation_id     text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  kind                text NOT NULL CHECK (kind IN ('announcement', 'message')),
  announcement_id     text REFERENCES chat_group_announcements(id) ON DELETE CASCADE,
  message_id          text REFERENCES messages(id) ON DELETE CASCADE,
  body                text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  author_user_id      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origin_at           timestamptz NOT NULL,
  pinned_by_user_id   text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pinned_at           timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'announcement') = (announcement_id IS NOT NULL)),
  CHECK ((kind = 'message') = (message_id IS NOT NULL))
);
CREATE UNIQUE INDEX chat_group_pins_announcement_idx ON chat_group_pins (announcement_id) WHERE announcement_id IS NOT NULL;
CREATE UNIQUE INDEX chat_group_pins_message_idx ON chat_group_pins (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX chat_group_pins_page_idx ON chat_group_pins (conversation_id, pinned_at DESC, id DESC);
ALTER TABLE chat_group_pins ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION chat_group_record_source_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_body text;
  source_author text;
  source_at timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'chat_group_announcements' THEN
    SELECT m.body, m.sender_user_id, m.created_at INTO source_body, source_author, source_at
      FROM messages m WHERE m.id = NEW.message_id AND m.conversation_id = NEW.conversation_id AND m.kind = 'text';
  ELSIF NEW.kind = 'announcement' THEN
    SELECT a.body, a.author_user_id, a.created_at INTO source_body, source_author, source_at
      FROM chat_group_announcements a WHERE a.id = NEW.announcement_id AND a.conversation_id = NEW.conversation_id;
  ELSE
    SELECT m.body, m.sender_user_id, m.created_at INTO source_body, source_author, source_at
      FROM messages m WHERE m.id = NEW.message_id AND m.conversation_id = NEW.conversation_id AND m.kind = 'text';
  END IF;
  IF source_author IS NULL THEN
    RAISE EXCEPTION 'record source must be a text message or announcement of the same conversation' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'chat_group_announcements' THEN
    IF NEW.body IS DISTINCT FROM source_body OR NEW.author_user_id IS DISTINCT FROM source_author OR NEW.created_at IS DISTINCT FROM source_at THEN
      RAISE EXCEPTION 'record copy must match its source text, author and time' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.body IS DISTINCT FROM source_body OR NEW.author_user_id IS DISTINCT FROM source_author OR NEW.origin_at IS DISTINCT FROM source_at THEN
    RAISE EXCEPTION 'record copy must match its source text, author and time' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER chat_group_announcements_source BEFORE INSERT ON chat_group_announcements FOR EACH ROW EXECUTE FUNCTION chat_group_record_source_check();
CREATE TRIGGER chat_group_pins_source BEFORE INSERT ON chat_group_pins FOR EACH ROW EXECUTE FUNCTION chat_group_record_source_check();

CREATE FUNCTION chat_group_record_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'group records cannot be edited' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER chat_group_announcements_immutable BEFORE UPDATE ON chat_group_announcements FOR EACH ROW EXECUTE FUNCTION chat_group_record_immutable();
CREATE TRIGGER chat_group_pins_immutable BEFORE UPDATE ON chat_group_pins FOR EACH ROW EXECUTE FUNCTION chat_group_record_immutable();
