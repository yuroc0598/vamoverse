ALTER TABLE offerings ADD COLUMN age_min int CHECK (age_min BETWEEN 5 AND 18);
ALTER TABLE offerings ADD COLUMN age_max int CHECK (age_max BETWEEN 5 AND 18);
ALTER TABLE offerings ADD CONSTRAINT offerings_age_range_check CHECK (age_min IS NULL OR age_max IS NULL OR age_min <= age_max);
