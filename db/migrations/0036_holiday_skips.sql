ALTER TABLE series_skips DROP CONSTRAINT series_skips_reason_check;
ALTER TABLE series_skips ADD CONSTRAINT series_skips_reason_check CHECK (reason IN ('event','holiday'));
