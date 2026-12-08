ALTER TABLE users ADD COLUMN about_me text CHECK (about_me IS NULL OR char_length(about_me) BETWEEN 1 AND 500)
