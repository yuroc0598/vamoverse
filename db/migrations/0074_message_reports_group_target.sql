ALTER TABLE message_reports ALTER COLUMN reported_user_id DROP NOT NULL;
ALTER TABLE message_reports ADD COLUMN target_type text NOT NULL DEFAULT 'user';
ALTER TABLE message_reports ADD CONSTRAINT message_reports_target_type_check CHECK (target_type IN ('user', 'group_conversation'));
ALTER TABLE message_reports ADD CONSTRAINT message_reports_target_shape CHECK ((target_type = 'user' AND reported_user_id IS NOT NULL) OR (target_type = 'group_conversation' AND reported_user_id IS NULL));
ALTER TABLE message_reports ADD CONSTRAINT message_reports_group_reason CHECK (target_type = 'user' OR (reason IS NOT NULL AND reason IN ('spam', 'harassment', 'other')));
CREATE UNIQUE INDEX message_reports_group_once ON message_reports (conversation_id, reporter_user_id) WHERE target_type = 'group_conversation' AND conversation_id IS NOT NULL;
