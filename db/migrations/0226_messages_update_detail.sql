ALTER TABLE messages ADD COLUMN update_detail text CHECK (update_detail IS NULL OR char_length(update_detail) <= 300);
