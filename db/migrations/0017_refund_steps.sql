ALTER TABLE payments ADD COLUMN reversed_cents int NOT NULL DEFAULT 0 CHECK (reversed_cents >= 0);
