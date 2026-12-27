ALTER TABLE sessions ADD COLUMN level_system text CHECK (level_system IN ('utr','ntrp','wtn'));
ALTER TABLE sessions ADD COLUMN level_min numeric(4,2);
ALTER TABLE sessions ADD COLUMN level_max numeric(4,2);
ALTER TABLE sessions ADD COLUMN level_tiers text[] CHECK (level_tiers <@ ARRAY[
  'red_ball', 'orange_ball', 'green_ball', 'new', 'beginner', 'advanced_beginner', 'intermediate', 'advanced']);
ALTER TABLE sessions ADD COLUMN age_min int CHECK (age_min BETWEEN 1 AND 18);
ALTER TABLE sessions ADD COLUMN age_max int CHECK (age_max BETWEEN 1 AND 18);
