ALTER TABLE users ADD COLUMN setup_open boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN setup_data jsonb NOT NULL DEFAULT '{}';
