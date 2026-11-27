ALTER TABLE offerings DROP COLUMN payment_rule;
ALTER TABLE offerings
  ADD COLUMN pay_methods text[] NOT NULL DEFAULT '{}' CHECK (pay_methods <@ ARRAY['card','venmo','zelle','cash']::text[]),
  ADD COLUMN card_timing text CHECK (card_timing IN ('at_booking','after_session')),
  ADD CONSTRAINT offerings_card_timing_methods_check CHECK ((card_timing IS NOT NULL) = ('card' = ANY(pay_methods))),
  ADD CONSTRAINT offerings_pay_methods_price_check CHECK ((price_cents > 0) = (cardinality(pay_methods) > 0));

ALTER TABLE events DROP COLUMN payment_rule;
ALTER TABLE events
  ADD COLUMN pay_methods text[] NOT NULL DEFAULT '{}' CHECK (pay_methods <@ ARRAY['card','venmo','zelle','cash']::text[]);

ALTER TABLE bookings DROP COLUMN payment_rule;
ALTER TABLE bookings
  ADD COLUMN pay_method text CHECK (pay_method IN ('card','venmo','zelle','cash')),
  ADD COLUMN card_timing text CHECK (card_timing IN ('at_booking','after_session')),
  ADD CONSTRAINT bookings_card_timing_method_check CHECK ((card_timing IS NOT NULL) = (pay_method IS NOT DISTINCT FROM 'card'));

ALTER TABLE event_registrations DROP COLUMN payment_rule;
ALTER TABLE event_registrations
  ADD COLUMN pay_method text CHECK (pay_method IN ('card','venmo','zelle','cash'));
