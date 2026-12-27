ALTER TABLE offerings DROP CONSTRAINT offerings_card_timing_check;
ALTER TABLE offerings ADD CONSTRAINT offerings_card_timing_check CHECK (card_timing IN ('at_booking','after_session','day_before'));
