ALTER TABLE event_days ADD COLUMN plan text CHECK (plan IS NULL OR (length(plan) BETWEEN 1 AND 500));
ALTER TABLE event_days ADD COLUMN plan_skills text[] NOT NULL DEFAULT '{}';
ALTER TABLE event_days ADD COLUMN plan_note text CHECK (plan_note IS NULL OR length(plan_note) BETWEEN 1 AND 120);
