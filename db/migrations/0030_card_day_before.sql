ALTER TABLE bookings DROP CONSTRAINT bookings_card_timing_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_card_timing_check CHECK (card_timing IN ('at_booking','after_session','day_before'));
