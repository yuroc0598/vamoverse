ALTER TABLE providers ADD COLUMN invite_code text NOT NULL DEFAULT substr(md5(random()::text || clock_timestamp()::text), 1, 12);
CREATE UNIQUE INDEX providers_invite_code ON providers (invite_code);

CREATE TABLE student_groups (
  id           text PRIMARY KEY,
  provider_id  text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX student_groups_provider_idx ON student_groups (provider_id);

CREATE TABLE student_group_members (
  group_id   text NOT NULL REFERENCES student_groups(id) ON DELETE CASCADE,
  player_id  text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, player_id)
);

CREATE TABLE provider_blocks (
  provider_id  text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  user_id      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, user_id)
);

DELETE FROM conversations WHERE kind = 'event_direct';
DROP INDEX conversations_one_event_direct;
DROP INDEX conversations_one_direct;
ALTER TABLE conversations DROP CONSTRAINT conversations_kind_check;
ALTER TABLE conversations DROP CONSTRAINT conversations_direct_check;
ALTER TABLE conversations DROP CONSTRAINT conversations_event_check;
ALTER TABLE conversations ADD COLUMN group_id text REFERENCES student_groups(id) ON DELETE CASCADE;
ALTER TABLE conversations ADD COLUMN mode text CHECK (mode IN ('chat', 'announcement'));
UPDATE conversations c SET mode = CASE WHEN c.kind = 'event' OR (SELECT o.audience FROM offerings o WHERE o.id = c.offering_id) = 'juniors' THEN 'announcement' ELSE 'chat' END
WHERE c.kind IN ('offering', 'event');
ALTER TABLE conversations ADD CONSTRAINT conversations_kind_check CHECK (kind IN ('direct', 'offering', 'event', 'group'));
ALTER TABLE conversations ADD CONSTRAINT conversations_direct_check CHECK ((kind = 'direct') = (direct_user_id IS NOT NULL));
ALTER TABLE conversations ADD CONSTRAINT conversations_event_check CHECK ((kind = 'event') = (event_id IS NOT NULL));
ALTER TABLE conversations ADD CONSTRAINT conversations_group_check CHECK ((kind = 'group') = (group_id IS NOT NULL));
ALTER TABLE conversations ADD CONSTRAINT conversations_mode_kind_check CHECK ((kind = 'direct') = (mode IS NULL));
CREATE UNIQUE INDEX conversations_one_direct ON conversations (provider_id, direct_user_id) WHERE kind = 'direct';
CREATE UNIQUE INDEX conversations_one_group ON conversations (group_id) WHERE kind = 'group';

ALTER TABLE conversation_members ADD COLUMN muted_at timestamptz;
ALTER TABLE conversation_members ADD COLUMN left_at timestamptz;
ALTER TABLE conversation_members ADD COLUMN left_by_sync boolean NOT NULL DEFAULT false;
ALTER TABLE conversation_members ADD COLUMN alias text;
ALTER TABLE conversation_members ADD COLUMN alias_noun text;
ALTER TABLE conversation_members ADD COLUMN show_name boolean NOT NULL DEFAULT false;
ALTER TABLE conversation_members ADD COLUMN marked_unread boolean NOT NULL DEFAULT false;
ALTER TABLE conversation_members ADD COLUMN hidden_at timestamptz;
CREATE UNIQUE INDEX conversation_members_alias ON conversation_members (conversation_id, alias);
CREATE UNIQUE INDEX conversation_members_alias_noun ON conversation_members (conversation_id, alias_noun);

ALTER TABLE messages ADD COLUMN kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'system'));
ALTER TABLE messages ALTER COLUMN sender_user_id DROP NOT NULL;
ALTER TABLE messages ADD COLUMN system_kind text CHECK (system_kind IN ('booked', 'joined'));
ALTER TABLE messages ADD CONSTRAINT messages_text_sender_check CHECK ((kind = 'text') = (sender_user_id IS NOT NULL));
ALTER TABLE messages ADD CONSTRAINT messages_system_kind_check2 CHECK ((kind = 'system') = (system_kind IS NOT NULL));

CREATE TABLE message_reports (
  id                text PRIMARY KEY,
  provider_id       text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  conversation_id   text REFERENCES conversations(id) ON DELETE SET NULL,
  reporter_user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason            text CHECK (length(reason) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE student_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_reports ENABLE ROW LEVEL SECURITY;
