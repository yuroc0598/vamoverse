ALTER TABLE packages ADD COLUMN duration_minutes int CHECK (duration_minutes BETWEEN 15 AND 480);
ALTER TABLE package_purchases ADD COLUMN duration_minutes int CHECK (duration_minutes BETWEEN 15 AND 480);
