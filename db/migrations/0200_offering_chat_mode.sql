ALTER TABLE offerings ADD COLUMN chat_mode text NOT NULL DEFAULT 'one';
ALTER TABLE offerings ADD CONSTRAINT offerings_chat_mode_check CHECK (chat_mode IN ('one', 'dates'));
ALTER TABLE offerings ADD COLUMN archive_after_weeks int DEFAULT 2;
ALTER TABLE offerings ADD CONSTRAINT offerings_archive_after_weeks_check CHECK (archive_after_weeks IS NULL OR archive_after_weeks IN (0, 1, 2, 4, 8));
UPDATE offerings SET chat_mode = 'dates', archive_after_weeks = 2;
