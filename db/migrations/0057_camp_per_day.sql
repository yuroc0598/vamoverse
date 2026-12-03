ALTER TABLE events ADD COLUMN pricing_mode text NOT NULL DEFAULT 'options' CHECK (pricing_mode IN ('options', 'full', 'per_day'));
ALTER TABLE events ADD COLUMN price_per_day_cents int CHECK (price_per_day_cents BETWEEN 0 AND 1000000);
ALTER TABLE events ADD COLUMN bring text CHECK (length(bring) <= 1000);
ALTER TABLE events ADD CONSTRAINT events_per_day_price_check CHECK ((pricing_mode = 'per_day') = (price_per_day_cents IS NOT NULL));
ALTER TABLE events ADD CONSTRAINT events_camp_only_check CHECK (kind = 'camp' OR (pricing_mode = 'options' AND bring IS NULL));
ALTER TABLE event_registrations ADD COLUMN day_ids text[] CHECK (day_ids IS NULL OR cardinality(day_ids) >= 1);
