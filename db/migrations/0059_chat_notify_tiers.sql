ALTER TABLE conversation_members ADD COLUMN notify_tier text NOT NULL DEFAULT 'all' CHECK (notify_tier IN ('all', 'mentions', 'updates'));
ALTER TABLE conversation_members ADD COLUMN mute_until timestamptz;
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_mute_shape_check CHECK (
  (muted_at IS NULL OR mute_until IS NULL) AND ((muted_at IS NULL AND mute_until IS NULL) OR notify_tier = 'all'));
ALTER TABLE conversation_members ADD COLUMN mute_choice text CHECK (mute_choice IN ('1h', '8h', '1w'));
ALTER TABLE conversation_members ADD CONSTRAINT conversation_members_mute_choice_shape_check CHECK (mute_choice IS NULL OR mute_until IS NOT NULL);
