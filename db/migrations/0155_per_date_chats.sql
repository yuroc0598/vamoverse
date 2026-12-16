ALTER TABLE conversations ADD COLUMN session_id text REFERENCES sessions(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX conversations_session_id_key ON conversations (session_id) WHERE session_id IS NOT NULL;
ALTER TABLE conversations ADD CONSTRAINT conversations_session_offering_check CHECK (session_id IS NULL OR kind = 'offering');
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_offering_id_key;
CREATE UNIQUE INDEX conversations_offering_whole_key ON conversations (offering_id) WHERE kind = 'offering' AND session_id IS NULL;
ALTER TABLE conversations DROP CONSTRAINT conversations_adult_group_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_adult_group_check CHECK (
  (kind = 'adult_group') = (creator_user_id IS NOT NULL)
  AND (kind = 'adult_group' OR (owner_user_id IS NULL AND (archived_at IS NULL OR (kind = 'offering' AND session_id IS NOT NULL))))
  AND (kind <> 'adult_group' OR ((archived_at IS NULL) = (owner_user_id IS NOT NULL))));
