ALTER TABLE players ADD COLUMN birth_year int;
ALTER TABLE players DROP CONSTRAINT players_check1;
ALTER TABLE players ADD CONSTRAINT players_junior_birth_check CHECK (guardian_user_id IS NULL OR birth_date IS NOT NULL OR birth_year IS NOT NULL);
