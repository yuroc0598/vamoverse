ALTER TABLE chat_group_details ADD COLUMN time_text text CHECK (time_text IS NULL OR length(time_text) BETWEEN 1 AND 120);
ALTER TABLE chat_group_details ADD COLUMN place_name text CHECK (place_name IS NULL OR length(place_name) BETWEEN 1 AND 120);
ALTER TABLE chat_group_details ADD COLUMN place_note text CHECK (place_note IS NULL OR length(place_note) BETWEEN 1 AND 240);
ALTER TABLE chat_group_details ADD CONSTRAINT chat_group_details_place_shape CHECK (place_note IS NULL OR place_name IS NOT NULL);
ALTER TABLE chat_group_details DROP CONSTRAINT chat_group_details_description_check;
ALTER TABLE chat_group_details ADD CONSTRAINT chat_group_details_description_check CHECK (description IS NULL OR length(description) BETWEEN 0 AND 2000);
