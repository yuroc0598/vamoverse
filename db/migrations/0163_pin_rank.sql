ALTER TABLE conversation_members ADD COLUMN pin_rank double precision;
UPDATE conversation_members SET pin_rank = -EXTRACT(EPOCH FROM pinned_at) WHERE pinned_at IS NOT NULL;
