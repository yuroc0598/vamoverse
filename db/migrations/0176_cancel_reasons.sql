ALTER TABLE bookings ADD COLUMN cancel_reason_key text CHECK (cancel_reason_key IN ('court_availability','weather','sick','injury','work_school','other','new_time_doesnt_work','new_place_doesnt_work'));
ALTER TABLE bookings ADD COLUMN cancel_note text CHECK (cancel_note IS NULL OR char_length(cancel_note) <= 120);
ALTER TABLE sessions ADD COLUMN cancel_reason_key text CHECK (cancel_reason_key IN ('court_availability','weather','sick','injury','work_school','other','new_time_doesnt_work','new_place_doesnt_work'));
ALTER TABLE sessions ADD COLUMN cancel_note text CHECK (cancel_note IS NULL OR char_length(cancel_note) <= 120);
