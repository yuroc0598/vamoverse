ALTER TABLE conversations ADD COLUMN creator_user_id text REFERENCES users(id);
ALTER TABLE conversations ADD COLUMN owner_user_id text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN archived_at timestamptz;
ALTER TABLE conversations DROP CONSTRAINT conversations_kind_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_kind_check CHECK (kind IN ('direct', 'offering', 'event', 'group', 'pair', 'adult_group')) NOT VALID;
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_kind_check;
ALTER TABLE conversations DROP CONSTRAINT conversations_provider_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_provider_check CHECK ((kind IN ('pair', 'adult_group')) = (provider_id IS NULL)) NOT VALID;
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_provider_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_adult_group_check CHECK (
  (kind = 'adult_group') = (creator_user_id IS NOT NULL)
  AND (kind = 'adult_group' OR (owner_user_id IS NULL AND archived_at IS NULL))
  AND (kind <> 'adult_group' OR ((archived_at IS NULL) = (owner_user_id IS NOT NULL)))) NOT VALID;
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_adult_group_check;
CREATE INDEX conversations_adult_group_owner_idx ON conversations (owner_user_id) WHERE kind = 'adult_group';

ALTER TABLE conversation_members ADD COLUMN left_reason text CHECK (left_reason IN ('left', 'removed', 'archived'));
ALTER TABLE conversation_members ADD COLUMN member_since timestamptz NOT NULL DEFAULT now();
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_left_reason_needs_left_at CHECK (left_reason IS NULL OR left_at IS NOT NULL);

CREATE TABLE chat_group_requests (
  creator_user_id text NOT NULL REFERENCES users(id),
  request_id      text NOT NULL,
  payload_hash    text NOT NULL,
  conversation_id text REFERENCES conversations(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (creator_user_id, request_id)
);
ALTER TABLE chat_group_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE chat_first_join DROP CONSTRAINT chat_first_join_kind_check;
ALTER TABLE chat_first_join ADD CONSTRAINT chat_first_join_kind_check CHECK (kind IN ('offering', 'event', 'group', 'adult_group'));
